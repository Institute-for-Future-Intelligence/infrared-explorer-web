#!/usr/bin/env node
/*
 * Copies the pure-TypeScript core of the app's lab projects (the AI Project
 * section, src/labProjects/) from the sibling app repository into
 * src/labProjects/core/, and records which commit the copies came from.
 *
 *   npm run sync:lab-core
 *
 * The files listed below are copied verbatim: they are edited in the app
 * repository (infrared-explorer-app/src/lib/labProjects/) and re-synced here,
 * never changed in place. Two files beside them are the website's own and
 * are not touched:
 *   - core/math.ts: the app's draws formulas with MathJax; the website's shim
 *     renders them with KaTeX behind the same `texToSvg` name.
 *   - core/aiSensors.ts: generated here from the server's AiSensorRec (the
 *     app's file keeps the phone's copy in AsyncStorage, which the web has no
 *     use for); only the `AiSensor` type that types.ts imports.
 *
 * A second group goes the other way round the stack: what the model is told
 * on the server — the prompt, the tool declarations, the model-call layer —
 * from the app repository's functions/src/ into functions/src/labCore/, for
 * the analyzer's Ask AI and AI Report (docs/analyzer-ai-app-flow-plan.md).
 * Three files beside those copies are the website's shims for what the app
 * files import (config.ts, secrets.ts, store.ts) and are not touched.
 *
 * A third group is the Process recipe (the app's Adjust panel): what a set of
 * its sliders and effects does to a picture — the numbers, the shaders, and
 * the order they go one over the other — from the app repository's src/lib/
 * into src/pictureAdjust/core/. The website runs it on Skia's own code
 * (CanvasKit), as the app's tests do, so a recording processed on the phone
 * looks processed here by the same source (src/pictureAdjust/).
 *
 * A fourth group is the measuring geometry: where the measure points of a
 * thermoprotractor and a heat flow arrow are, what the arrow makes of their
 * temperatures, and the colour-against-temperature chart's arithmetic — from
 * the app repository's src/lib/ into src/measure/core/, so a protractor drawn
 * on the phone and one drawn here are the same shape read the same way.
 *
 * A fifth group is the synthesized Blended view's recipe: how the lines of a
 * visible frame are laid over the infrared picture — from the app repository's
 * src/lib/msxSynthParams.ts into src/utils/msxCore/. The app draws it with
 * shaders and the website over a canvas's pixels, both held to the same
 * arithmetic in that one file.
 *
 * No dependencies; Node 18+. docs: infrared-explorer-app/docs/proposals/
 * ai-projects-web.md §3.1 ("A-class" code).
 */

import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import process from 'node:process';

const here = dirname(fileURLToPath(import.meta.url));
const webRoot = resolve(here, '..');
const appRoot = resolve(webRoot, '..', 'infrared-explorer-app');
const srcDir = join(appRoot, 'src', 'lib', 'labProjects');
const outDir = join(webRoot, 'src', 'labProjects', 'core');
const serverSrcDir = join(appRoot, 'functions', 'src');
const serverOutDir = join(webRoot, 'functions', 'src', 'labCore');
const pictureSrcDir = join(appRoot, 'src', 'lib');
const pictureOutDir = join(webRoot, 'src', 'pictureAdjust', 'core');
const measureOutDir = join(webRoot, 'src', 'measure', 'core');
const msxOutDir = join(webRoot, 'src', 'utils', 'msxCore');

/**
 * The server files copied as they are (functions/src/labCore/): what the
 * model is told and how it is called. They import `./config`, `./secrets`
 * and `./store`, which the website's shims beside them provide.
 */
const SERVER_FILES = ['prompt.ts', 'toolSchemas.ts', 'llm.ts', 'partialJson.ts', 'textDiff.ts'];

/**
 * The Process recipe (src/pictureAdjust/core/), copied as it is: the sliders
 * and their shader, the effects' shaders, and how they are composed. They
 * import only each other.
 */
const PICTURE_FILES = ['pictureAdjustParams.ts', 'pictureEffectParams.ts', 'adjustCompose.ts'];

/**
 * The measuring geometry (src/measure/core/), copied as it is from the app's
 * src/lib/: the shaped line probes (probeShapes.ts imports nothing), and the
 * colour-against-temperature arithmetic with the region mean it averages a
 * patch by (colorTemp.ts imports regionSample.ts, which imports nothing);
 * and the virtual sensors — their kinds, what each reads from a frame and
 * over a run of frames, and how a reading is written (virtualSensors.ts
 * imports nothing); and the one list of every instrument put on the picture —
 * the four basic ones and the sensors — as a shape, a reading and a
 * conversion each (instruments.ts imports virtualSensors.ts).
 */
const MEASURE_FILES = [
  'probeShapes.ts',
  'regionSample.ts',
  'colorTemp.ts',
  'pictureRotation.ts',
  'virtualSensors.ts',
  'instruments.ts',
];

/**
 * The synthesized Blended view's recipe (src/utils/msxCore/), copied as it is
 * from the app's src/lib/: the numbers, the shader sources the app runs, and
 * the same recipe over plain pixels, which is what the website runs. It
 * imports nothing.
 */
const MSX_FILES = ['msxSynthParams.ts'];

/** The files copied as they are (all pure TypeScript: no React Native import). */
const FILES = [
  'types.ts',
  'markdown.ts',
  'replies.ts',
  'pictures.ts',
  'captureNumbers.ts',
  'projectLink.ts',
  'empty.ts',
  'models.ts',
  'reportExport.ts',
  // P1 (the conversation): the status wording, the quota wording, the plan
  // editor's Markdown → HTML half, and the Generate Report gate. runStatus.ts
  // imports `type {RunView} from './runner'`: core/runner.ts (website-side,
  // not synced) re-exports that type from the website's own runner.
  'runStatus.ts',
  'quota.ts',
  'planEditor.ts',
  'reportMaterial.ts',
  // P2 (the captures): the overview's curve compression and sheet layout,
  // the run_code sandbox page (browser code already: the website only swaps
  // its WebView bridge for postMessage, in ../sandboxHost.ts), and the
  // camera-motion / shutter detector read from frame-stats.bin. sandboxPage.ts
  // imports '../heatmap' and '../recordingFormat': ../heatmap.ts and
  // ../recordingFormat.ts beside core/ are the website's shims for them.
  'compress.ts',
  'overviewTiles.ts',
  'sandboxPage.ts',
  // lives beside labProjects/ in the app (src/lib/frameSelection.ts); pure, no imports
  {from: '../frameSelection.ts', to: 'frameSelection.ts'},
];

/** A listing entry's source path (relative to the app's labProjects folder) and its name here. */
const entryOf = (f) => (typeof f === 'string' ? {from: f, to: f} : f);

/** Imports a copied file must not carry: one of these means it is not pure and must not be synced. */
const FORBIDDEN_IMPORT = /from\s+['"](react-native|@react-native|react-native-[^'"]*|@shopify\/[^'"]*|mathjax-full)/;

if (!existsSync(srcDir)) {
  console.error(`sync-lab-core: app repository not found at ${srcDir}`);
  process.exit(1);
}
mkdirSync(outDir, { recursive: true });

let commit = 'unknown';
let commitDate = 'unknown';
try {
  commit = execFileSync('git', ['-C', appRoot, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  commitDate = execFileSync('git', ['-C', appRoot, 'show', '-s', '--format=%cI', 'HEAD'], {
    encoding: 'utf8',
  }).trim();
} catch (err) {
  console.warn('sync-lab-core: could not read the app repository commit', err?.message ?? err);
}

for (const entry of FILES) {
  const {from: rel, to: name} = entryOf(entry);
  const from = join(srcDir, rel);
  if (!existsSync(from)) {
    console.error(`sync-lab-core: ${rel} is missing from ${srcDir}`);
    process.exit(1);
  }
  const text = readFileSync(from, 'utf8');
  const bad = text.match(FORBIDDEN_IMPORT);
  if (bad) {
    console.error(`sync-lab-core: ${rel} imports ${bad[1]}; it is not pure and cannot be copied`);
    process.exit(1);
  }
  copyFileSync(from, join(outDir, name));
  console.log(`copied ${name}${rel === name ? '' : ` (from ${rel})`}`);
}

// The AiSensor type alone, as the server keeps a sensor the AI placed on a take
// (functions/src/store.ts AiSensorRec; the app's lib/labProjects/aiSensors.ts
// derives the same shape from its ThermometerProbe).
const aiSensors = `/*
 * GENERATED by scripts/sync-lab-core.mjs — do not edit.
 *
 * A sensor the AI placed on a capture (place_sensors), as the project keeps
 * it: where it reads and how it is drawn. Mirrors AiSensorRec in the app
 * repository's functions/src/store.ts (the app's own aiSensors.ts derives the
 * same shape from its thermometer probe and keeps the phone's copy in
 * AsyncStorage, which the website has no use for).
 */

export interface AiSensor {
  /** Where it reads, as a fraction of the frame's width and height (0–1). */
  x: number;
  y: number;
  name?: string;
  color?: string;
  width?: number;
  shape?: number;
  /** The user restyled it after the AI placed it. */
  userStyled?: boolean;
  aiPlaced?: boolean;
  /** An area sensor: its kind and size; absent for a point. */
  area?: { kind: 'point' | 'rect' | 'ellipse'; w: number; h: number };
}
`;
writeFileSync(join(outDir, 'aiSensors.ts'), aiSensors);
console.log('generated aiSensors.ts');

const source = `# Synced copies — do not edit here

The TypeScript files in this folder (except \`math.ts\` and the generated
\`aiSensors.ts\`) are **verbatim copies** of files in the app repository,
\`infrared-explorer-app/src/lib/labProjects/\`. Edit them there, then run
\`npm run sync:lab-core\` in this repository to bring the change over. A change
made here is lost on the next sync.

- Source commit: \`${commit}\`
- Source commit date: ${commitDate}
- Synced on: ${new Date().toISOString()}

Files copied:

${FILES.map((f) => {
  const {from: rel, to: name} = entryOf(f);
  return rel === name ? `- \`${name}\`` : `- \`${name}\` (from \`src/lib/${rel.replace(/^\.\.\//, '')}\`)`;
}).join('\n')}

Website-side files beside them (not synced):

- \`math.ts\` — KaTeX shim behind the app's \`texToSvg\` name (the app draws formulas with MathJax).
- \`aiSensors.ts\` — generated by the sync script: the \`AiSensor\` type only.
- \`runner.ts\` — a type-only shim: re-exports the website runner's \`RunView\` so the copied \`runStatus.ts\` resolves \`./runner\`.
- \`../heatmap.ts\`, \`../recordingFormat.ts\` (beside this folder) — shims for the \`../heatmap\` and \`../recordingFormat\` the copied \`sandboxPage.ts\` imports: the app's \`paletteRgba\` over the website's palette table, and the frame constants from the website's \`utils/constants.ts\`.

Not synced, rewritten for the website (their app originals import AsyncStorage, the app's cache, its files or a WebView):
\`../consent.ts\` (localStorage note), \`../discard.ts\` (the website's bundle store), \`../runner.ts\`
(httpsCallable.stream + zustand; the browser-tool loop and resumePending as the app's), \`../planEditorDom.ts\`
(the HTML → Markdown half of the app's \`planEditor.ts\` EDITOR_SCRIPT, as TypeScript over the page's DOM).
P2 (the captures): \`../cloudTake.ts\` (the app's \`takeData.ts\`, reading the experiment's cloud copy under
\`recordings/{id}/\` instead of the phone's files), \`../render.ts\` (the app's Skia drawing as Canvas 2D, same
sizes, fonts, palette and scale bar), \`../overview.ts\` and \`../browserTools.ts\` (the app's \`phoneTools.ts\`
\`takeOverview\` and \`look\`, and \`runCode.ts\`; measure / chart / place_sensors are not on the website),
\`../sandboxHost.ts\` (the app's \`CodeSandboxHost.tsx\` + \`sandbox.ts\`: a hidden sandboxed iframe, the page's
WebView bridge swapped for postMessage), \`../codeState.ts\` (the app's, over IndexedDB per account and project).
`;
writeFileSync(join(outDir, 'SOURCE.md'), source);
console.log(`wrote SOURCE.md (${commit.slice(0, 7)})`);

// ---- the server's half: functions/src/labCore/

mkdirSync(serverOutDir, { recursive: true });
for (const name of SERVER_FILES) {
  const from = join(serverSrcDir, name);
  if (!existsSync(from)) {
    console.error(`sync-lab-core: functions/src/${name} is missing from ${serverSrcDir}`);
    process.exit(1);
  }
  const text = readFileSync(from, 'utf8');
  const bad = text.match(FORBIDDEN_IMPORT);
  if (bad) {
    console.error(`sync-lab-core: functions/src/${name} imports ${bad[1]}; it cannot be copied`);
    process.exit(1);
  }
  copyFileSync(from, join(serverOutDir, name));
  console.log(`copied functions/labCore/${name}`);
}
writeFileSync(
  join(serverOutDir, 'SOURCE.md'),
  `# Synced copies — do not edit here

The TypeScript files in this folder except \`config.ts\`, \`secrets.ts\` and \`store.ts\` are
**verbatim copies** of files in the app repository, \`infrared-explorer-app/functions/src/\`: what the
model is told (\`prompt.ts\`, \`toolSchemas.ts\`) and how it is called (\`llm.ts\`, with
\`partialJson.ts\` and \`textDiff.ts\`). Edit them there, then run \`npm run sync:lab-core\` here. A
change made here is lost on the next sync. The analyzer's Ask AI and AI Report run on them
(\`functions/src/recordingAi/\`; docs/analyzer-ai-app-flow-plan.md).

- Source commit: \`${commit}\`
- Source commit date: ${commitDate}
- Synced on: ${new Date().toISOString()}

Files copied:

${SERVER_FILES.map((f) => `- \`${f}\``).join('\n')}

Website-side shims beside them (not synced), standing in for what the copies import:

- \`config.ts\` — the constants \`prompt.ts\` and \`llm.ts\` read (the safety rule, the code-only switch, the
  output cap, the reasoning effort, the web-search switch) and the provider / model-spec types.
- \`secrets.ts\` — \`apiKeyFor\` over the website's own Secret Manager params (../aiSecrets.ts).
- \`store.ts\` — the document types \`prompt.ts\` names (ProjectDoc, ImageDoc, TurnDoc …), types only; the
  recording AI's own store (../recordingAi/store.ts) uses the same shapes.
`,
);
console.log(`wrote functions/labCore/SOURCE.md (${commit.slice(0, 7)})`);

// ---- the Process recipe: src/pictureAdjust/core/

mkdirSync(pictureOutDir, { recursive: true });
for (const name of PICTURE_FILES) {
  const from = join(pictureSrcDir, name);
  if (!existsSync(from)) {
    console.error(`sync-lab-core: src/lib/${name} is missing from ${pictureSrcDir}`);
    process.exit(1);
  }
  const text = readFileSync(from, 'utf8');
  const bad = text.match(FORBIDDEN_IMPORT);
  if (bad) {
    console.error(`sync-lab-core: src/lib/${name} imports ${bad[1]}; it is not pure and cannot be copied`);
    process.exit(1);
  }
  // What it imports must come along: a relative import of a file that is not in the list would not resolve here.
  for (const m of text.matchAll(/from\s+['"]\.\/([^'"]+)['"]/g)) {
    if (!PICTURE_FILES.includes(`${m[1]}.ts`)) {
      console.error(`sync-lab-core: src/lib/${name} imports ./${m[1]}, which is not copied with it`);
      process.exit(1);
    }
  }
  copyFileSync(from, join(pictureOutDir, name));
  console.log(`copied pictureAdjust/core/${name}`);
}
writeFileSync(
  join(pictureOutDir, 'SOURCE.md'),
  `# Synced copies — do not edit here

The TypeScript files in this folder are **verbatim copies** of files in the app repository,
\`infrared-explorer-app/src/lib/\`: the Process recipe (the app's Adjust panel) — what its sliders and
effects do to a picture (\`pictureAdjustParams.ts\`, \`pictureEffectParams.ts\`) and the order they go one
over the other (\`adjustCompose.ts\`). Edit them there, then run \`npm run sync:lab-core\` here. A change
made here is lost on the next sync.

- Source commit: \`${commit}\`
- Source commit date: ${commitDate}
- Synced on: ${new Date().toISOString()}

Files copied:

${PICTURE_FILES.map((f) => `- \`${f}\``).join('\n')}

Website-side files beside this folder (not synced): \`../adjustFrameJob.ts\` runs the recipe on CanvasKit
— the app's \`pictureAdjust.ts\` (its \`rasterKit\`, \`drawOnce\`, \`adjustShader\`) written against
CanvasKit's API over WebGL; \`../adjustFrame.ts\` hands frames to it in workers; \`../doc.ts\` reads the
settings an upload carries (the app's \`experimentDoc.ts\` \`PictureAdjustDoc\`).
`,
);
console.log(`wrote pictureAdjust/core/SOURCE.md (${commit.slice(0, 7)})`);

// ---- the measuring geometry: src/measure/core/

mkdirSync(measureOutDir, { recursive: true });
for (const name of MEASURE_FILES) {
  const from = join(pictureSrcDir, name);
  if (!existsSync(from)) {
    console.error(`sync-lab-core: src/lib/${name} is missing from ${pictureSrcDir}`);
    process.exit(1);
  }
  const text = readFileSync(from, 'utf8');
  const bad = text.match(FORBIDDEN_IMPORT);
  if (bad) {
    console.error(`sync-lab-core: src/lib/${name} imports ${bad[1]}; it is not pure and cannot be copied`);
    process.exit(1);
  }
  // What it imports must come along, and nothing from outside the group (the app's types, its theme).
  for (const m of text.matchAll(/from\s+['"]([^'"]+)['"]/g)) {
    if (!m[1].startsWith('./') || !MEASURE_FILES.includes(`${m[1].slice(2)}.ts`)) {
      console.error(`sync-lab-core: src/lib/${name} imports ${m[1]}, which is not copied with it`);
      process.exit(1);
    }
  }
  copyFileSync(from, join(measureOutDir, name));
  console.log(`copied measure/core/${name}`);
}
writeFileSync(
  join(measureOutDir, 'SOURCE.md'),
  `# Synced copies — do not edit here

The TypeScript files in this folder are **verbatim copies** of files in the app repository,
\`infrared-explorer-app/src/lib/\`: where the measure points of a thermoprotractor and a heat flow arrow
are and what the arrow makes of their temperatures (\`probeShapes.ts\`), and the colour-against-temperature
chart's arithmetic (\`colorTemp.ts\`, over the region mean in \`regionSample.ts\`), and the virtual sensors
(\`virtualSensors.ts\`: what each kind is and reads), and the list of every instrument put on the picture
(\`instruments.ts\`: the four basic ones and the sensors, as a shape, a reading and a conversion each).
Edit them there, then run \`npm run sync:lab-core\` here. A change made here is lost on the next sync.

- Source commit: \`${commit}\`
- Source commit date: ${commitDate}
- Synced on: ${new Date().toISOString()}

Files copied:

${MEASURE_FILES.map((f) => `- \`${f}\``).join('\n')}

Website-side files that use them (not synced): \`src/utils/lineProfile.ts\` (a profile line's kind, label
and samples), \`src/pages/experimentAnalyzer/profileLine/\` (the markers on the frame) and
\`src/pages/experimentAnalyzer/charts/colorTempPlot.tsx\`; for the virtual sensors,
\`src/pages/experimentAnalyzer/sensors/\` (the markers on the frame, the library, the Sensor log chart);
for the list of instruments, \`src/pages/experimentAnalyzer/instruments/\` (a recording's three stores read
as one list). Tests of the copies: \`src/measure/virtualSensors.test.ts\`, \`src/measure/instruments.test.ts\`,
and every instrument's readings held to a baseline in \`src/measure/instrumentBaseline.test.ts\`.
`,
);
console.log(`wrote measure/core/SOURCE.md (${commit.slice(0, 7)})`);

// ---- the synthesized Blended view's recipe: src/utils/msxCore/

mkdirSync(msxOutDir, { recursive: true });
for (const name of MSX_FILES) {
  const from = join(pictureSrcDir, name);
  if (!existsSync(from)) {
    console.error(`sync-lab-core: src/lib/${name} is missing from ${pictureSrcDir}`);
    process.exit(1);
  }
  const text = readFileSync(from, 'utf8');
  const bad = text.match(FORBIDDEN_IMPORT);
  if (bad) {
    console.error(`sync-lab-core: src/lib/${name} imports ${bad[1]}; it is not pure and cannot be copied`);
    process.exit(1);
  }
  // What it imports must come along, and nothing from outside the group.
  for (const m of text.matchAll(/from\s+['"]([^'"]+)['"]/g)) {
    if (!m[1].startsWith('./') || !MSX_FILES.includes(`${m[1].slice(2)}.ts`)) {
      console.error(`sync-lab-core: src/lib/${name} imports ${m[1]}, which is not copied with it`);
      process.exit(1);
    }
  }
  copyFileSync(from, join(msxOutDir, name));
  console.log(`copied utils/msxCore/${name}`);
}
writeFileSync(
  join(msxOutDir, 'SOURCE.md'),
  `# Synced copies — do not edit here

The TypeScript files in this folder are **verbatim copies** of files in the app repository,
\`infrared-explorer-app/src/lib/\`: the synthesized Blended view's recipe (\`msxSynthParams.ts\`) — how a
visible frame's lines are laid over the infrared picture, as numbers, as the shaders the app runs, and as
the same arithmetic over plain pixels (\`blendPixels\`), which is what the website runs. Edit them there,
then run \`npm run sync:lab-core\` here. A change made here is lost on the next sync.

- Source commit: \`${commit}\`
- Source commit date: ${commitDate}
- Synced on: ${new Date().toISOString()}

Files copied:

${MSX_FILES.map((f) => `- \`${f}\``).join('\n')}

Website-side files that use them (not synced): \`src/utils/msxSynth.ts\` (decodes the two frames, reads
their pixels, runs the recipe, encodes the result) and what makes frames with it in workers
(\`src/utils/blendedFrameJob.ts\`).
`,
);
console.log(`wrote utils/msxCore/SOURCE.md (${commit.slice(0, 7)})`);
