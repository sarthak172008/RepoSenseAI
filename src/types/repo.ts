export type ExplanationMode = 'beginner' | 'advanced';

export interface LanguageShare {
  name: string;
  bytes: number;
  percentage: number;
}

export interface RepoMetadata {
  owner: string;
  name: string;
  fullName: string;
  description: string | null;
  htmlUrl: string;
  avatarUrl: string;
  defaultBranch: string;
  stars: number;
  forks: number;
  openIssues: number;
  watchers: number;
  sizeKb: number;
  primaryLanguage: string | null;
  license: string | null;
  topics: string[];
  updatedAt: string;
  languages: LanguageShare[];
}

export interface TreeEntry {
  path: string;
  type: 'blob' | 'tree';
  size?: number;
}

export interface SampledFile {
  path: string;
  size: number;
  truncated: boolean;
  content: string;
}

export interface DeterministicMetrics {
  totalFiles: number;
  totalDirectories: number;
  treeTruncated: boolean;
  sampledFileCount: number;
  testFileCount: number;
  configFilesDetected: string[];
  entryPointsDetected: string[];
  largestSampledFiles: Array<{ path: string; size: number }>;
}

export interface ArchitectureNode {
  id: string;
  label: string;
  layer: string;
  description: string;
  files: string[];
}

export interface ArchitectureEdge {
  from: string;
  to: string;
  label: string;
}

export interface RepoAnalysis {
  projectOverview: {
    summary: string;
    problemSolved: string;
    targetUsers: string;
    confirmedFacts: string[];
    inferredInsights: string[];
  };
  techStack: Array<{
    name: string;
    category: string;
    role: string;
    evidenceFile: string;
  }>;
  architecture: {
    pattern: string;
    overview: string;
    dataFlowSummary: string;
    nodes: ArchitectureNode[];
    edges: ArchitectureEdge[];
  };
  folderStructure: Array<{
    path: string;
    kind: string;
    purpose: string;
  }>;
  coreFunctionality: Array<{
    feature: string;
    description: string;
    keyFiles: string[];
  }>;
  executionFlow: Array<{
    stepNumber: number;
    title: string;
    description: string;
    involvedFiles: string[];
  }>;
  importantFiles: Array<{
    path: string;
    role: string;
    complexity: string;
    keyExportsOrLogic: string;
  }>;
  setupGuide: {
    prerequisites: string[];
    installCommands: string[];
    runCommands: string[];
    envNotes: string;
    confirmedFrom: string;
  };
  beginnerGuide: {
    analogy: string;
    plainEnglishSummary: string;
    whereToStartReading: string[];
    keyTerms: Array<{ term: string; meaning: string }>;
  };
  advancedInsights: {
    architecturalTradeoffs: string[];
    complexityHotspots: Array<{
      area: string;
      observation: string;
      file: string;
    }>;
    suggestedImprovements: Array<{
      title: string;
      rationale: string;
      priority: string;
    }>;
    potentialIssues: string[];
  };
  suggestedQuestions: string[];
}

export interface AnalyzeResponse {
  metadata: RepoMetadata;
  tree: TreeEntry[];
  metrics: DeterministicMetrics;
  contextFiles: SampledFile[];
  analysis: RepoAnalysis;
}

export interface FileInspectionResponse {
  path: string;
  size: number;
  truncated: boolean;
  content: string;
  explanation?: {
    summary: string;
    responsibility: string;
    keySymbols: Array<{ name: string; description: string }>;
    connections: string[];
    complexityNote: string;
  };
}

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}
