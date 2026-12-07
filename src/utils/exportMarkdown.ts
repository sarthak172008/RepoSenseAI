import type { AnalyzeResponse } from '../types/repo';

export function buildMarkdownDocumentation(data: AnalyzeResponse): string {
  const { metadata, metrics, analysis } = data;
  const lines: string[] = [];

  lines.push(`# ${metadata.fullName} — Project Documentation`);
  lines.push('');
  if (metadata.description) {
    lines.push(`> ${metadata.description}`);
    lines.push('');
  }
  lines.push(
    `- **Repository**: ${metadata.htmlUrl}`,
    `- **Default Branch**: \`${metadata.defaultBranch}\``,
    `- **Primary Language**: ${metadata.primaryLanguage ?? 'Unknown'}`,
    `- **License**: ${metadata.license ?? 'Unspecified'}`,
    `- **Coverage**: ${metrics.sampledFileCount} key files analyzed out of ${metrics.totalFiles} files in tree`,
    '',
  );

  lines.push('## 1. Project Overview');
  lines.push(analysis.projectOverview.summary);
  lines.push('');
  lines.push(`**Problem Solved:** ${analysis.projectOverview.problemSolved}`);
  lines.push('');
  lines.push(`**Target Users:** ${analysis.projectOverview.targetUsers}`);
  lines.push('');
  lines.push('### Confirmed Facts (Observed in Repository)');
  analysis.projectOverview.confirmedFacts.forEach((f) => lines.push(`- ${f}`));
  lines.push('');
  lines.push('### AI Inferences');
  analysis.projectOverview.inferredInsights.forEach((i) => lines.push(`- ${i}`));
  lines.push('');

  lines.push('## 2. Technology Stack');
  lines.push('| Technology | Category | Role | Evidence File |');
  lines.push('| --- | --- | --- | --- |');
  analysis.techStack.forEach((t) => {
    lines.push(`| ${t.name} | ${t.category} | ${t.role} | \`${t.evidenceFile}\` |`);
  });
  lines.push('');

  lines.push('## 3. Architecture');
  lines.push(`**Pattern:** ${analysis.architecture.pattern}`);
  lines.push('');
  lines.push(analysis.architecture.overview);
  lines.push('');
  lines.push(`**Data Flow:** ${analysis.architecture.dataFlowSummary}`);
  lines.push('');

  lines.push('## 4. Folder Structure');
  analysis.folderStructure.forEach((f) => {
    lines.push(`- \`${f.path}\` (${f.kind}): ${f.purpose}`);
  });
  lines.push('');

  lines.push('## 5. Core Functionality');
  analysis.coreFunctionality.forEach((c) => {
    lines.push(`### ${c.feature}`);
    lines.push(c.description);
    lines.push(`- Key files: ${c.keyFiles.map((k) => `\`${k}\``).join(', ')}`);
    lines.push('');
  });

  lines.push('## 6. Execution Flow');
  analysis.executionFlow
    .slice()
    .sort((a, b) => a.stepNumber - b.stepNumber)
    .forEach((step) => {
      lines.push(`${step.stepNumber}. **${step.title}** — ${step.description} (${step.involvedFiles.map((f) => `\`${f}\``).join(', ')})`);
    });
  lines.push('');

  lines.push('## 7. Important Code Files');
  analysis.importantFiles.forEach((f) => {
    lines.push(`- \`${f.path}\` (${f.complexity}): ${f.role} — ${f.keyExportsOrLogic}`);
  });
  lines.push('');

  lines.push('## 8. Setup Guide');
  lines.push(`*Confirmed from: ${analysis.setupGuide.confirmedFrom}*`);
  lines.push('');
  if (analysis.setupGuide.prerequisites.length > 0) {
    lines.push('**Prerequisites:**');
    analysis.setupGuide.prerequisites.forEach((p) => lines.push(`- ${p}`));
    lines.push('');
  }
  if (analysis.setupGuide.installCommands.length > 0) {
    lines.push('**Install:**');
    lines.push('```bash');
    analysis.setupGuide.installCommands.forEach((c) => lines.push(c));
    lines.push('```');
    lines.push('');
  }
  if (analysis.setupGuide.runCommands.length > 0) {
    lines.push('**Run Locally:**');
    lines.push('```bash');
    analysis.setupGuide.runCommands.forEach((c) => lines.push(c));
    lines.push('```');
    lines.push('');
  }
  if (analysis.setupGuide.envNotes) {
    lines.push(`**Environment Notes:** ${analysis.setupGuide.envNotes}`);
    lines.push('');
  }

  lines.push('## 9. Beginner Guide');
  lines.push(`**Analogy:** ${analysis.beginnerGuide.analogy}`);
  lines.push('');
  lines.push(analysis.beginnerGuide.plainEnglishSummary);
  lines.push('');
  if (analysis.beginnerGuide.whereToStartReading.length > 0) {
    lines.push('**Where to Start Reading:**');
    analysis.beginnerGuide.whereToStartReading.forEach((item, idx) =>
      lines.push(`${idx + 1}. ${item}`),
    );
    lines.push('');
  }

  lines.push('## 10. Advanced Insights & Suggested Improvements');
  analysis.advancedInsights.architecturalTradeoffs.forEach((t) =>
    lines.push(`- **Trade-off:** ${t}`),
  );
  analysis.advancedInsights.suggestedImprovements.forEach((s) =>
    lines.push(`- **[${s.priority}] ${s.title}:** ${s.rationale}`),
  );

  return lines.join('\n');
}

export function downloadMarkdownFile(data: AnalyzeResponse): void {
  const markdown = buildMarkdownDocumentation(data);
  const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  const safeName = data.metadata.name.replace(/[^A-Za-z0-9_.-]/g, '_');
  anchor.href = url;
  anchor.download = `${safeName}-reposense-docs.md`;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}
