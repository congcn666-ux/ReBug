import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import pc from 'picocolors';
import { inspectRebugBundle, unpackRebugBundle } from '@rebug/protocol';

export interface InspectCommandOptions {
  json?: boolean;
}

export async function runInspectCommand(
  bundlePath: string,
  options: InspectCommandOptions = {},
  writeOut: (text: string) => void = (t) => process.stdout.write(`${t}\n`),
) {
  const absPath = resolve(bundlePath);
  const raw = await readFile(absPath);
  const bytes = new Uint8Array(raw);
  const summary = inspectRebugBundle(bytes);
  const unpacked = await unpackRebugBundle(bytes, { hydrateBlobs: false });
  const inversions = unpacked.causalGraph.responseOrderEdges.filter((e) => e.isInversion);

  const payload = {
    file: absPath,
    ...summary,
    inversions,
  };

  if (options.json) {
    writeOut(JSON.stringify(payload, null, 2));
    return payload;
  }

  const lines: string[] = [
    `${pc.bold(pc.cyan('ReBug Bundle Inspection'))} — ${pc.dim(absPath)}`,
    `  ID:          ${summary.manifest.bundleId} (schema v${summary.manifest.schemaVersion})`,
    ...(summary.manifest.title ? [`  Title:       ${summary.manifest.title}`] : []),
    `  Origin:      ${summary.manifest.siteOrigin}`,
    `  Captured By: ${summary.manifest.capturedBy} @ ${summary.manifest.createdAt}`,
    `  Size:        ${(summary.archiveByteLength / 1024).toFixed(1)} KB (${summary.blobCount} external blobs, ${summary.screenshotNames.length} screenshots)`,
    `  Events:      ${summary.manifest.actionCount} actions | ${summary.manifest.networkCount} network | ${summary.manifest.diagnosticCount} diagnostics`,
    `  Oracle:      ${pc.yellow(summary.oracle.kind)} ${JSON.stringify(summary.oracle)}`,
    `  Privacy:     ${
      summary.privacyReport.sanitized
        ? pc.green(`Sanitized (${summary.privacyReport.totalReplacements} replacements)`)
        : pc.red('Unsanitized')
    }`,
    `  Race Edges:  ${summary.causalSummary.inversionEdgeCount} inversions (${summary.causalSummary.requiredRaceEdgeCount} marked required)`,
  ];

  if (inversions.length > 0) {
    lines.push('  Detected Race Inversions:');
    for (const edge of inversions) {
      const reqTag = edge.required ? pc.red(' [REQUIRED]') : '';
      lines.push(
        `    • ${edge.beforeRequestId} finished BEFORE ${edge.afterRequestId} (overlap ${edge.overlapMs}ms)${reqTag}`,
      );
    }
  }

  writeOut(lines.join('\n'));
  return payload;
}
