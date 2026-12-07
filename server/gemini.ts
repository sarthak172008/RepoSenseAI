import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type {
  ChatMessage,
  DeterministicMetrics,
  ExplanationMode,
  FileInspectionResponse,
  RepoAnalysis,
  RepoMetadata,
  SampledFile,
  TreeEntry,
} from '../src/types/repo.js';

export class GeminiServiceError extends Error {
  status: number;

  constructor(message: string, status = 500) {
    super(message);
    this.name = 'GeminiServiceError';
    this.status = status;
  }
}

function resolveGeminiApiKey(): string {
  const candidates = [
    process.env.GEMINI_API_KEY,
    process.env.GOOGLE_GEMINI_API_KEY,
    process.env.GOOGLE_API_KEY,
  ];
  for (const raw of candidates) {
    if (!raw) continue;
    const cleaned = raw.trim().replace(/^['"]|['"]$/g, '').trim();
    if (cleaned && cleaned !== 'MY_GEMINI_API_KEY') {
      return cleaned;
    }
  }
  return '';
}

function getAiClient(): GoogleGenAI {
  const apiKey = resolveGeminiApiKey();
  if (!apiKey) {
    throw new GeminiServiceError(
      process.env.VERCEL
        ? 'GEMINI_API_KEY is not configured. Add GEMINI_API_KEY in Vercel Project Settings > Environment Variables (enable for Production and Preview) and redeploy.'
        : 'GEMINI_API_KEY is not configured. Please check the Settings > Secrets panel or your .env file.',
      500,
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function extractReadableGeminiMessage(raw: string): string {
  try {
    const parsed = JSON.parse(raw) as { error?: { message?: string; code?: number } };
    if (parsed?.error?.message) {
      return parsed.error.message;
    }
  } catch {
    // Raw message is not JSON
  }
  return raw;
}

function isTransientGeminiError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    msg.includes('503') ||
    msg.includes('unavailable') ||
    msg.includes('high demand') ||
    msg.includes('500') ||
    msg.includes('internal')
  );
}

async function withGeminiRetry<T>(fn: () => Promise<T>): Promise<T> {
  const delays = [900, 2200];
  let lastError: unknown;

  for (let attempt = 0; attempt <= delays.length; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (attempt < delays.length && isTransientGeminiError(err)) {
        await new Promise((resolve) => setTimeout(resolve, delays[attempt]));
        continue;
      }
      throw err;
    }
  }

  throw lastError;
}

function handleGeminiError(err: unknown): never {
  if (err instanceof GeminiServiceError) {
    throw err;
  }
  const rawMessage = err instanceof Error ? err.message : String(err);
  const readable = extractReadableGeminiMessage(rawMessage);
  const lower = readable.toLowerCase();

  if (lower.includes('api_key_invalid') || lower.includes('permission_denied') || lower.includes('403')) {
    throw new GeminiServiceError(
      process.env.VERCEL
        ? 'Gemini API authentication failed. Please verify GEMINI_API_KEY in Vercel Project Settings > Environment Variables.'
        : 'Gemini API authentication failed. Please verify your GEMINI_API_KEY in the Settings > Secrets panel.',
      403,
    );
  }
  if (lower.includes('resource_exhausted') || lower.includes('429') || lower.includes('quota')) {
    throw new GeminiServiceError(
      'Gemini API quota limit reached. Please wait a moment or check your Gemini API billing and quota.',
      429,
    );
  }
  if (lower.includes('unavailable') || lower.includes('high demand') || rawMessage.includes('503')) {
    throw new GeminiServiceError(
      'Gemini AI is temporarily experiencing high demand. Please retry in a few seconds.',
      503,
    );
  }
  throw new GeminiServiceError(`AI analysis failed: ${readable}`, 502);
}

function buildRepositoryPromptContext(
  metadata: RepoMetadata,
  tree: TreeEntry[],
  metrics: DeterministicMetrics,
  sampledFiles: SampledFile[],
): string {
  const treePreview = tree
    .slice(0, 160)
    .map((e) => `${e.type === 'tree' ? '[DIR]' : '[FILE]'} ${e.path}`)
    .join('\n');

  const filesSection = sampledFiles
    .map(
      (f) =>
        `=== FILE: ${f.path} (${f.size} bytes${f.truncated ? ', truncated' : ''}) ===\n${f.content}`,
    )
    .join('\n\n');

  return [
    `REPOSITORY METADATA:`,
    `- Full Name: ${metadata.fullName}`,
    `- Description: ${metadata.description ?? 'None provided'}`,
    `- Primary Language: ${metadata.primaryLanguage ?? 'Unknown'}`,
    `- Languages Breakdown: ${metadata.languages.map((l) => `${l.name} (${l.percentage}%)`).join(', ') || 'Unavailable'}`,
    `- Default Branch: ${metadata.defaultBranch}`,
    `- License: ${metadata.license ?? 'Unspecified'}`,
    `- Topics: ${metadata.topics.join(', ') || 'None'}`,
    `- Metrics: ${metrics.totalFiles} total files, ${metrics.totalDirectories} directories, ${metrics.testFileCount} test files, tree truncated=${metrics.treeTruncated}`,
    `- Detected Entry Points: ${metrics.entryPointsDetected.join(', ') || 'None clearly matched'}`,
    `- Detected Config Files: ${metrics.configFilesDetected.join(', ') || 'None clearly matched'}`,
    ``,
    `DIRECTORY & FILE TREE (first ${Math.min(tree.length, 260)} entries of ${metrics.totalFiles} files):`,
    treePreview,
    ``,
    `SAMPLED SOURCE & DOCUMENTATION FILES (${sampledFiles.length} files):`,
    filesSection,
  ].join('\n');
}

const ANALYSIS_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    projectOverview: {
      type: Type.OBJECT,
      properties: {
        summary: { type: Type.STRING },
        problemSolved: { type: Type.STRING },
        targetUsers: { type: Type.STRING },
        confirmedFacts: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: 'Facts directly observed in fetched files, manifests, or GitHub metadata.',
        },
        inferredInsights: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: 'Reasonable architectural or behavioral inferences where full source was not sampled.',
        },
      },
      required: ['summary', 'problemSolved', 'targetUsers', 'confirmedFacts', 'inferredInsights'],
    },
    techStack: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          name: { type: Type.STRING },
          category: { type: Type.STRING },
          role: { type: Type.STRING },
          evidenceFile: { type: Type.STRING },
        },
        required: ['name', 'category', 'role', 'evidenceFile'],
      },
    },
    architecture: {
      type: Type.OBJECT,
      properties: {
        pattern: { type: Type.STRING },
        overview: { type: Type.STRING },
        dataFlowSummary: { type: Type.STRING },
        nodes: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              id: { type: Type.STRING },
              label: { type: Type.STRING },
              layer: { type: Type.STRING },
              description: { type: Type.STRING },
              files: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
            required: ['id', 'label', 'layer', 'description', 'files'],
          },
        },
        edges: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              from: { type: Type.STRING },
              to: { type: Type.STRING },
              label: { type: Type.STRING },
            },
            required: ['from', 'to', 'label'],
          },
        },
      },
      required: ['pattern', 'overview', 'dataFlowSummary', 'nodes', 'edges'],
    },
    folderStructure: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          path: { type: Type.STRING },
          kind: { type: Type.STRING },
          purpose: { type: Type.STRING },
        },
        required: ['path', 'kind', 'purpose'],
      },
    },
    coreFunctionality: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          feature: { type: Type.STRING },
          description: { type: Type.STRING },
          keyFiles: { type: Type.ARRAY, items: { type: Type.STRING } },
        },
        required: ['feature', 'description', 'keyFiles'],
      },
    },
    executionFlow: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          stepNumber: { type: Type.INTEGER },
          title: { type: Type.STRING },
          description: { type: Type.STRING },
          involvedFiles: { type: Type.ARRAY, items: { type: Type.STRING } },
        },
        required: ['stepNumber', 'title', 'description', 'involvedFiles'],
      },
    },
    importantFiles: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          path: { type: Type.STRING },
          role: { type: Type.STRING },
          complexity: { type: Type.STRING },
          keyExportsOrLogic: { type: Type.STRING },
        },
        required: ['path', 'role', 'complexity', 'keyExportsOrLogic'],
      },
    },
    setupGuide: {
      type: Type.OBJECT,
      properties: {
        prerequisites: { type: Type.ARRAY, items: { type: Type.STRING } },
        installCommands: { type: Type.ARRAY, items: { type: Type.STRING } },
        runCommands: { type: Type.ARRAY, items: { type: Type.STRING } },
        envNotes: { type: Type.STRING },
        confirmedFrom: { type: Type.STRING },
      },
      required: ['prerequisites', 'installCommands', 'runCommands', 'envNotes', 'confirmedFrom'],
    },
    beginnerGuide: {
      type: Type.OBJECT,
      properties: {
        analogy: { type: Type.STRING },
        plainEnglishSummary: { type: Type.STRING },
        whereToStartReading: { type: Type.ARRAY, items: { type: Type.STRING } },
        keyTerms: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              term: { type: Type.STRING },
              meaning: { type: Type.STRING },
            },
            required: ['term', 'meaning'],
          },
        },
      },
      required: ['analogy', 'plainEnglishSummary', 'whereToStartReading', 'keyTerms'],
    },
    advancedInsights: {
      type: Type.OBJECT,
      properties: {
        architecturalTradeoffs: { type: Type.ARRAY, items: { type: Type.STRING } },
        complexityHotspots: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              area: { type: Type.STRING },
              observation: { type: Type.STRING },
              file: { type: Type.STRING },
            },
            required: ['area', 'observation', 'file'],
          },
        },
        suggestedImprovements: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              rationale: { type: Type.STRING },
              priority: { type: Type.STRING },
            },
            required: ['title', 'rationale', 'priority'],
          },
        },
        potentialIssues: { type: Type.ARRAY, items: { type: Type.STRING } },
      },
      required: [
        'architecturalTradeoffs',
        'complexityHotspots',
        'suggestedImprovements',
        'potentialIssues',
      ],
    },
    suggestedQuestions: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
    },
  },
  required: [
    'projectOverview',
    'techStack',
    'architecture',
    'folderStructure',
    'coreFunctionality',
    'executionFlow',
    'importantFiles',
    'setupGuide',
    'beginnerGuide',
    'advancedInsights',
    'suggestedQuestions',
  ],
};

export async function analyzeRepositoryWithGemini(
  metadata: RepoMetadata,
  tree: TreeEntry[],
  metrics: DeterministicMetrics,
  sampledFiles: SampledFile[],
  mode: ExplanationMode = 'beginner',
): Promise<RepoAnalysis> {
  const ai = getAiClient();
  const contextText = buildRepositoryPromptContext(metadata, tree, metrics, sampledFiles);

  const systemInstruction = [
    `You are RepoSense AI, a senior software architect explaining a GitHub codebase.`,
    `CRITICAL GROUNDING RULES:`,
    `1. Base every claim strictly on the provided repository metadata, folder tree, and sampled file contents.`,
    `2. Never invent file paths, dependencies, scripts, or features that do not appear in the provided context.`,
    `3. Clearly distinguish confirmed facts (observed in README, package.json/manifests, or sampled source files) from inferences.`,
    `4. For architecture.nodes, provide 4 to 6 clean logical components (using layer values from: client, api, service, data, config, core) and valid edges referencing those exact node IDs.`,
    `5. For setupGuide, extract actual install and run commands observed in README or manifest scripts (e.g. package.json scripts, pyproject.toml, Makefile). If commands are not explicitly present, note that clearly.`,
    `6. Current primary tone preference: ${mode === 'beginner' ? 'Beginner-friendly, clear, approachable explanations alongside complete technical accuracy' : 'Senior-engineer depth, precise architectural terminology, and concrete trade-offs'}. Still populate both beginnerGuide and advancedInsights thoroughly.`,
    `7. For suggestedQuestions, generate 4 crisp, specific questions a developer would ask about this exact repository.`,
    `8. Keep descriptions crisp and high-signal (1-2 sentences per field, 4-6 items per array) so the analysis completes quickly and remains easy to scan.`,
  ].join('\n');

  try {
    const response = await withGeminiRetry(() =>
      ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Analyze this public GitHub repository and produce a comprehensive structured explanation.\n\n${contextText}`,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: ANALYSIS_RESPONSE_SCHEMA,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      }),
    );

    const rawJson = (response.text ?? '').trim();
    if (!rawJson) {
      throw new GeminiServiceError('Gemini returned an empty analysis response.', 502);
    }
    try {
      return JSON.parse(rawJson) as RepoAnalysis;
    } catch {
      throw new GeminiServiceError('Gemini returned invalid JSON for repository analysis.', 502);
    }
  } catch (err) {
    handleGeminiError(err);
  }
}

export async function explainFileWithGemini(
  repoFullName: string,
  filePath: string,
  fileContent: string,
  mode: ExplanationMode = 'beginner',
): Promise<NonNullable<FileInspectionResponse['explanation']>> {
  const ai = getAiClient();

  const schema = {
    type: Type.OBJECT,
    properties: {
      summary: { type: Type.STRING },
      responsibility: { type: Type.STRING },
      keySymbols: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            name: { type: Type.STRING },
            description: { type: Type.STRING },
          },
          required: ['name', 'description'],
        },
      },
      connections: {
        type: Type.ARRAY,
        items: { type: Type.STRING },
      },
      complexityNote: { type: Type.STRING },
    },
    required: ['summary', 'responsibility', 'keySymbols', 'connections', 'complexityNote'],
  };

  try {
    const response = await withGeminiRetry(() =>
      ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Repository: ${repoFullName}\nFile Path: ${filePath}\n\nFile Contents:\n${fileContent}`,
        config: {
          systemInstruction: `You are RepoSense AI. Explain the provided source file strictly from its contents in ${mode === 'beginner' ? 'clear, beginner-friendly language' : 'concise, technical engineering detail'}. Cite actual exported functions, classes, types, or imports present in the file. Do not invent behavior not visible in the code.`,
          responseMimeType: 'application/json',
          responseSchema: schema,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      }),
    );

    const rawJson = (response.text ?? '').trim();
    if (!rawJson) {
      throw new GeminiServiceError('Gemini returned an empty file explanation.', 502);
    }
    try {
      return JSON.parse(rawJson) as NonNullable<FileInspectionResponse['explanation']>;
    } catch {
      throw new GeminiServiceError('Gemini returned invalid JSON for file explanation.', 502);
    }
  } catch (err) {
    handleGeminiError(err);
  }
}

export async function answerRepoQuestionWithGemini(params: {
  metadata: RepoMetadata;
  tree: TreeEntry[];
  metrics: DeterministicMetrics;
  contextFiles: SampledFile[];
  history: ChatMessage[];
  question: string;
  mode: ExplanationMode;
}): Promise<string> {
  const ai = getAiClient();
  const { metadata, tree, metrics, contextFiles, history, question, mode } = params;

  const contextText = buildRepositoryPromptContext(metadata, tree, metrics, contextFiles);

  const systemInstruction = [
    `You are the RepoSense AI Assistant answering questions about the GitHub repository "${metadata.fullName}".`,
    `STRICT GROUNDING RULES:`,
    `- Answer ONLY using the fetched repository metadata, directory tree, and sampled file contents below.`,
    `- Always reference exact file paths (e.g. \`src/index.ts\`) when explaining where logic lives.`,
    `- If the user asks about a file or implementation detail that was NOT included in the sampled files, explicitly state: "That specific file/detail wasn't included in the sampled context (I can see its path in the tree if present, or you can click it in the folder tree to inspect it directly)." Do NOT guess or fabricate code.`,
    `- Clearly label any reasonable architectural inference as an inference vs. a confirmed fact from the sampled files.`,
    `- Explanation style: ${mode === 'beginner' ? 'Beginner-friendly, clear analogies and plain English without losing file accuracy.' : 'Advanced developer mode: concise, implementation-focused, highlighting patterns and trade-offs.'}`,
    ``,
    `REPOSITORY CONTEXT:`,
    contextText,
  ].join('\n');

  const recentHistory = history.slice(-8).map((msg) => ({
    role: msg.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: msg.content }],
  }));

  try {
    const response = await withGeminiRetry(() =>
      ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: [
          ...recentHistory,
          { role: 'user', parts: [{ text: question }] },
        ],
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      }),
    );

    return (
      response.text?.trim() ||
      'I could not generate an answer from the repository context. Please try rephrasing your question.'
    );
  } catch (err) {
    handleGeminiError(err);
  }
}
