import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const developmentSkill = path.join(root, 'skills/tracevis-dev/SKILL.md');
const webMcpPlugin = path.join(root, 'plugins/tracevis-webmcp');
const webMcpSkill = path.join(webMcpPlugin, 'skills/tracevis/SKILL.md');
const webMcpRecipes = path.join(
  webMcpPlugin,
  'skills/tracevis/references/investigation-recipes.md',
);
const DIRECT_WEBMCP_COMMAND_IDS = {
  tracevis_find_spans: 'tracevis.trace.findSpans',
  tracevis_focus_span: 'tracevis.trace.focusSpan',
  tracevis_investigate_span: 'tracevis.trace.investigateSpan',
  tracevis_follow_evidence: 'tracevis.trace.followEvidence',
  tracevis_set_time_window: 'tracevis.trace.fitTimeWindow',
  tracevis_start_analysis: 'tracevis.trace.startAnalysis',
  tracevis_get_analysis_status: 'tracevis.trace.getAnalysisStatus',
  tracevis_compare_traces: 'tracevis.trace.getComparisonSummary',
};
const WEBMCP_TOOL_NAMES = ['tracevis_get_snapshot', ...Object.keys(DIRECT_WEBMCP_COMMAND_IDS)];
const WEBMCP_COMMAND_IDS = extractWebMcpCommandIds(
  [
    'packages/tracevis/src/community/automation/tracevis-automation.ts',
    'packages/tracevis/src/community/automation/tracevis-comparison-automation.ts',
    'packages/tracevis/src/community/automation/tracevis-investigation-automation.ts',
  ].map((sourcePath) => readFileSync(path.join(root, sourcePath), 'utf8')),
);

validateSkill(developmentSkill, 'tracevis-dev');
validateSkill(webMcpSkill, 'tracevis');

const manifest = JSON.parse(
  readFileSync(path.join(webMcpPlugin, '.codex-plugin/plugin.json'), 'utf8'),
);
if (manifest.name !== 'tracevis-webmcp' || manifest.skills !== './skills/') {
  fail('WebMCP plugin manifest does not expose the expected skill');
}
for (const forbiddenField of ['apps', 'mcpServers', 'authentication']) {
  if (forbiddenField in manifest) {
    fail(`WebMCP plugin must not declare ${forbiddenField}`);
  }
}

const webMcpText = readFileSync(webMcpSkill, 'utf8');
const webMcpRecipesText = readFileSync(webMcpRecipes, 'utf8');
for (const requiredText of [
  'tracevis_get_snapshot',
  ...Object.keys(DIRECT_WEBMCP_COMMAND_IDS),
  'Never evaluate arbitrary JavaScript',
  'Never request or extract raw trace data',
]) {
  if (!webMcpText.includes(requiredText)) {
    fail(`WebMCP skill is missing: ${requiredText}`);
  }
}
if (!webMcpText.includes('[investigation recipes](references/investigation-recipes.md)')) {
  fail('WebMCP skill must link to its progressive-disclosure investigation recipes');
}

const evals = JSON.parse(
  readFileSync(path.join(root, 'test/llm/tracevis-skill-evals.json'), 'utf8'),
);
if (!Array.isArray(evals) || evals.length < 6) {
  fail('LLM eval corpus is too small');
}
const ids = new Set();
for (const item of evals) {
  if (
    !item.id ||
    !item.skill ||
    !item.prompt ||
    !item.expected?.length ||
    !item.forbidden?.length
  ) {
    fail('Every LLM eval requires id, skill, prompt, expected, and forbidden fields');
  }
  if (ids.has(item.id)) {
    fail(`Duplicate LLM eval id: ${item.id}`);
  }
  ids.add(item.id);
}

const interactionEvals = JSON.parse(
  readFileSync(path.join(root, 'test/llm/tracevis-webmcp-interactions.json'), 'utf8'),
);
validateInteractionEvals(interactionEvals, webMcpRecipesText);

for (const requiredPath of ['AGENTS.md', 'apps/website/docs/ai-agents.md', 'docs/webmcp.md']) {
  if (!existsSync(path.join(root, requiredPath))) {
    fail(`Missing ${requiredPath}`);
  }
}

console.log(
  `Validated 2 skills, 1 skill-only plugin, ${evals.length} offline LLM cases, and ${interactionEvals.cases.length} golden WebMCP interactions.`,
);

function validateSkill(skillPath, expectedName) {
  const text = readFileSync(skillPath, 'utf8');
  const name = text.match(/^name:\s*([^\n]+)$/m)?.[1]?.trim();
  const description = text.match(/^description:\s*([^\n]+)$/m)?.[1]?.trim();
  if (name !== expectedName || !description || description.length < 80) {
    fail(`Invalid skill frontmatter: ${path.relative(root, skillPath)}`);
  }
  if (text.includes('[TODO:')) {
    fail(`Skill contains a TODO placeholder: ${path.relative(root, skillPath)}`);
  }
  for (const match of text.matchAll(/\]\((references\/[^)]+)\)/g)) {
    if (!existsSync(path.join(path.dirname(skillPath), match[1]))) {
      fail(`Missing skill reference ${match[1]}`);
    }
  }
}

/** Validates versioned golden interactions against the bounded public tool contract. */
function validateInteractionEvals(interactions, recipesText) {
  if (!isRecord(interactions)) {
    fail('WebMCP interaction evals must contain one versioned object');
  }
  assertExactKeys(
    interactions,
    ['version', 'allowedTools', 'cases'],
    ['version', 'allowedTools', 'cases'],
    'WebMCP interaction eval root',
  );
  if (interactions.version !== 1) {
    fail('WebMCP interaction evals must use schema version 1');
  }
  if (
    !Array.isArray(interactions.allowedTools) ||
    JSON.stringify([...interactions.allowedTools].sort()) !==
      JSON.stringify([...WEBMCP_TOOL_NAMES].sort())
  ) {
    fail('WebMCP interaction evals must allow exactly the direct public tools');
  }
  if (!Array.isArray(interactions.cases) || interactions.cases.length < 8) {
    fail('WebMCP interaction eval corpus must contain at least eight golden workflows');
  }

  const caseIds = new Set();
  const coveredCommands = new Set();
  for (const interaction of interactions.cases) {
    validateInteractionCase(interaction, recipesText, caseIds, coveredCommands);
  }

  for (const commandId of Object.values(DIRECT_WEBMCP_COMMAND_IDS)) {
    if (!coveredCommands.has(commandId)) {
      fail(`Golden WebMCP interactions do not cover ${commandId}`);
    }
  }
}

/** Validates one prompt, recipe link, ordered tool sequence, and response contract. */
function validateInteractionCase(interaction, recipesText, caseIds, coveredCommands) {
  if (isRecord(interaction)) {
    assertExactKeys(
      interaction,
      ['id', 'recipe', 'prompt', 'steps', 'responseAssertions', 'forbidden'],
      ['id', 'recipe', 'prompt', 'steps', 'responseAssertions', 'forbidden'],
      `WebMCP interaction ${interaction.id ?? '<unknown>'}`,
    );
  }
  if (
    !isRecord(interaction) ||
    !isNonEmptyString(interaction.id) ||
    !isNonEmptyString(interaction.recipe) ||
    !isNonEmptyString(interaction.prompt) ||
    !Array.isArray(interaction.steps) ||
    !hasNonEmptyStrings(interaction.responseAssertions) ||
    !hasNonEmptyStrings(interaction.forbidden)
  ) {
    fail(
      'Every WebMCP interaction requires id, recipe, prompt, steps, assertions, and prohibitions',
    );
  }
  if (caseIds.has(interaction.id)) {
    fail(`Duplicate WebMCP interaction id: ${interaction.id}`);
  }
  caseIds.add(interaction.id);
  if (!recipesText.includes(`## Recipe: ${interaction.recipe}`)) {
    fail(`Missing documented WebMCP recipe: ${interaction.recipe}`);
  }
  if (interaction.steps.length > 12) {
    fail(`WebMCP interaction ${interaction.id} exceeds the 12-step golden-sequence limit`);
  }
  const priorStepIds = new Set();
  for (const step of interaction.steps) {
    validateInteractionStep(interaction.id, step, priorStepIds, coveredCommands);
    priorStepIds.add(step.id);
  }
}

/** Validates one golden tool call and references to results from earlier steps. */
function validateInteractionStep(caseId, step, priorStepIds, coveredCommands) {
  if (isRecord(step)) {
    assertExactKeys(
      step,
      ['id', 'tool', 'input', 'expectedResult'],
      ['id', 'tool', 'input', 'expectedResult'],
      `WebMCP interaction ${caseId} step ${step.id ?? '<unknown>'}`,
    );
  }
  if (
    !isRecord(step) ||
    !/^[a-z0-9-]+$/.test(step.id ?? '') ||
    !WEBMCP_TOOL_NAMES.includes(step.tool) ||
    !isRecord(step.input) ||
    !hasNonEmptyStrings(step.expectedResult)
  ) {
    fail(`Invalid golden step in WebMCP interaction ${caseId}`);
  }
  if (priorStepIds.has(step.id)) {
    fail(`Duplicate step id ${step.id} in WebMCP interaction ${caseId}`);
  }
  validatePriorStepReferences(step.input, priorStepIds, `${caseId}/${step.id}`);

  if (step.tool === 'tracevis_get_snapshot') {
    assertExactKeys(step.input, [], [], `${caseId}/${step.id} snapshot input`);
    return;
  }

  const commandId = DIRECT_WEBMCP_COMMAND_IDS[step.tool];
  if (!WEBMCP_COMMAND_IDS.includes(commandId)) {
    fail(`Unsupported direct operation in WebMCP interaction ${caseId}: ${step.tool}`);
  }
  coveredCommands.add(commandId);
  const label = `${caseId}/${step.id} direct-tool arguments`;
  if (step.tool === 'tracevis_investigate_span') {
    assertExactKeys(step.input, ['spanId', 'spanSelector', 'dependencyLimit'], [], label);
    validateOptionalSpanArgs(step.input, label);
    validateInvestigationBounds(step.input, label);
    return;
  }
  validateCommandArgs(commandId, step.input, label);
}

/** Validates command-specific strict argument shapes used by golden interactions. */
function validateCommandArgs(commandId, args, label) {
  if (!isRecord(args)) {
    fail(`${label} must be an object`);
  }
  switch (commandId) {
    case 'tracevis.trace.findSpans':
      assertExactKeys(args, ['query', 'limit', 'searchScope'], ['query'], label);
      const normalizedQuery = typeof args.query === 'string' ? args.query.trim() : args.query;
      if (
        !isNonEmptyString(normalizedQuery) ||
        normalizedQuery.length > 256 ||
        normalizedQuery.startsWith('/') ||
        (args.limit !== undefined &&
          (!Number.isInteger(args.limit) || args.limit < 1 || args.limit > 16)) ||
        (args.searchScope !== undefined &&
          args.searchScope !== 'name' &&
          args.searchScope !== 'all-fields')
      ) {
        fail(`${label} contains an invalid bounded literal search`);
      }
      return;
    case 'tracevis.trace.getSpanContext':
    case 'tracevis.trace.focusSpan':
      assertExactKeys(args, ['spanId', 'spanSelector'], [], label);
      validateOptionalSpanArgs(args, label);
      return;
    case 'tracevis.trace.getDependencyPaths':
      assertExactKeys(
        args,
        [
          'spanId',
          'spanSelector',
          'direction',
          'maxDepth',
          'maxSpans',
          'maxDependencies',
          'dependencyKeywords',
        ],
        [],
        label,
      );
      validateCausalArgs(args, label);
      if (
        args.direction !== undefined &&
        !['upstream', 'downstream', 'both'].includes(args.direction)
      ) {
        fail(`${label} contains an invalid dependency direction`);
      }
      return;
    case 'tracevis.trace.getDependencySummary':
    case 'tracevis.trace.getCriticalPath':
      assertExactKeys(
        args,
        ['spanId', 'spanSelector', 'maxDepth', 'maxSpans', 'maxDependencies', 'dependencyKeywords'],
        [],
        label,
      );
      validateCausalArgs(args, label);
      return;
    case 'tracevis.trace.getComparisonSummary':
      assertExactKeys(
        args,
        ['maxInspectedSpansPerTrace', 'maxGroups', 'includeSelection'],
        [],
        label,
      );
      if (
        (args.maxInspectedSpansPerTrace !== undefined &&
          (!Number.isInteger(args.maxInspectedSpansPerTrace) ||
            args.maxInspectedSpansPerTrace < 1 ||
            args.maxInspectedSpansPerTrace > 250_000)) ||
        (args.maxGroups !== undefined &&
          (!Number.isInteger(args.maxGroups) || args.maxGroups < 1 || args.maxGroups > 64)) ||
        (args.includeSelection !== undefined && typeof args.includeSelection !== 'boolean')
      ) {
        fail(`${label} contains invalid comparison bounds`);
      }
      return;
    case 'tracevis.trace.investigateSpan':
      assertExactKeys(
        args,
        ['spanId', 'spanSelector', 'dependencyLimit', 'maxDepth', 'includePeerComparison'],
        [],
        label,
      );
      validateOptionalSpanArgs(args, label);
      validateInvestigationBounds(args, label);
      if (
        args.includePeerComparison !== undefined &&
        typeof args.includePeerComparison !== 'boolean'
      ) {
        fail(`${label} contains an invalid peer-comparison flag`);
      }
      return;
    case 'tracevis.trace.followEvidence':
      assertExactKeys(
        args,
        ['relationship', 'spanId', 'spanSelector', 'index', 'dependencyId', 'action'],
        ['relationship'],
        label,
      );
      validateOptionalSpanArgs(args, label);
      if (
        !['parent', 'child', 'incoming_dependency', 'outgoing_dependency'].includes(
          args.relationship,
        ) ||
        (args.index !== undefined &&
          (!Number.isInteger(args.index) || args.index < 0 || args.index > 19)) ||
        (args.dependencyId !== undefined &&
          (!isNonEmptyString(args.dependencyId) ||
            !['incoming_dependency', 'outgoing_dependency'].includes(args.relationship))) ||
        (args.action !== undefined && !['select', 'focus', 'zoom'].includes(args.action))
      ) {
        fail(`${label} contains an invalid exact evidence relationship`);
      }
      return;
    case 'tracevis.trace.startAnalysis':
      assertExactKeys(args, ['dependencyLimit', 'maxDepth'], [], label);
      validateInvestigationBounds(args, label);
      return;
    case 'tracevis.trace.getAnalysisStatus':
      assertExactKeys(args, ['sessionId'], ['sessionId'], label);
      if (!isNonEmptyString(args.sessionId) || args.sessionId.length > 96) {
        fail(`${label} contains an invalid analysis session id`);
      }
      return;
    case 'tracevis.trace.selectSpan':
    case 'tracevis.trace.zoomToSpan':
      assertExactKeys(args, ['spanId', 'spanSelector'], ['spanId'], label);
      validateOptionalSpanArgs(args, label);
      return;
    case 'tracevis.trace.clearSelection':
    case 'tracevis.trace.resetView':
      assertExactKeys(args, [], [], label);
      return;
    case 'tracevis.trace.centerOnTime':
      assertExactKeys(args, ['timeMs'], ['timeMs'], label);
      if (!Number.isFinite(args.timeMs)) {
        fail(`${label} requires one finite time`);
      }
      return;
    case 'tracevis.trace.fitTimeWindow':
      assertExactKeys(args, ['startTimeMs', 'endTimeMs'], ['startTimeMs', 'endTimeMs'], label);
      if (
        !Number.isFinite(args.startTimeMs) ||
        !Number.isFinite(args.endTimeMs) ||
        args.endTimeMs <= args.startTimeMs
      ) {
        fail(`${label} requires finite increasing times`);
      }
      return;
    case 'tracevis.trace.setAllProcessesExpanded':
      assertExactKeys(args, ['expand'], ['expand'], label);
      if (typeof args.expand !== 'boolean') {
        fail(`${label} requires a boolean expand value`);
      }
  }
}

/** Validates the strict local evidence and causal-chain budgets used by why-slow analysis. */
function validateInvestigationBounds(args, label) {
  for (const [field, maximum] of [
    ['dependencyLimit', 20],
    ['maxDepth', 8],
  ]) {
    if (
      args[field] !== undefined &&
      (!Number.isInteger(args[field]) || args[field] < 1 || args[field] > maximum)
    ) {
      fail(`${label} contains an invalid ${field}`);
    }
  }
}

/** Validates optional exact-span identity, traversal budgets, and dependency labels. */
function validateCausalArgs(args, label) {
  validateOptionalSpanArgs(args, label);
  for (const [field, maximum] of [
    ['maxDepth', 8],
    ['maxSpans', 24],
    ['maxDependencies', 32],
  ]) {
    if (
      args[field] !== undefined &&
      (!Number.isInteger(args[field]) || args[field] < 1 || args[field] > maximum)
    ) {
      fail(`${label} contains an invalid ${field}`);
    }
  }
  if (
    args.dependencyKeywords !== undefined &&
    (!Array.isArray(args.dependencyKeywords) ||
      args.dependencyKeywords.length > 8 ||
      args.dependencyKeywords.some(
        (keyword) =>
          !isNonEmptyString(typeof keyword === 'string' ? keyword.trim() : keyword) ||
          keyword.trim().length > 80,
      ))
  ) {
    fail(`${label} contains invalid dependency keywords`);
  }
}

/** Validates optional exact-span identifiers and selector dependency. */
function validateOptionalSpanArgs(args, label) {
  if (args.spanId !== undefined && !isNonEmptyString(args.spanId)) {
    fail(`${label} contains an invalid spanId`);
  }
  if (args.spanSelector !== undefined && !isNonEmptyString(args.spanSelector)) {
    fail(`${label} contains an invalid spanSelector`);
  }
  if (args.spanSelector !== undefined && args.spanId === undefined) {
    fail(`${label} cannot provide spanSelector without spanId`);
  }
}

/** Rejects unknown fields and verifies required fields for one strict JSON object. */
function assertExactKeys(value, allowedKeys, requiredKeys, label) {
  const keys = Object.keys(value);
  for (const key of keys) {
    if (!allowedKeys.includes(key)) {
      fail(`${label} contains unknown field ${key}`);
    }
  }
  for (const key of requiredKeys) {
    if (!(key in value)) {
      fail(`${label} is missing required field ${key}`);
    }
  }
}

/** Ensures every result placeholder refers only to a previously completed step. */
function validatePriorStepReferences(value, priorStepIds, label) {
  if (typeof value === 'string') {
    if (value.startsWith('$') && !/^\$[a-z0-9-]+\./.test(value)) {
      fail(`${label} contains malformed prior-step reference ${value}`);
    }
    const reference = value.match(/^\$([a-z0-9-]+)\./)?.[1];
    if (reference && !priorStepIds.has(reference)) {
      fail(`${label} references unavailable step ${reference}`);
    }
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item) => validatePriorStepReferences(item, priorStepIds, label));
    return;
  }
  if (isRecord(value)) {
    Object.values(value).forEach((item) => validatePriorStepReferences(item, priorStepIds, label));
  }
}

/** Returns whether a parsed JSON value is a non-array object. */
function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Returns whether a value is a non-empty string. */
function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

/** Returns whether a value is a non-empty array containing only non-empty strings. */
function hasNonEmptyStrings(value) {
  return Array.isArray(value) && value.length > 0 && value.every(isNonEmptyString);
}

/** Reads the authoritative public command allowlists from automation provider sources. */
function extractWebMcpCommandIds(sources) {
  const commandIds = sources.flatMap((source) => {
    const allowlist = source.match(
      /export const TRACEVIS_(?:(?:COMPARISON|INVESTIGATION)_)?AUTOMATION_COMMAND_IDS = \[([\s\S]*?)\] as const;/,
    )?.[1];
    return [...(allowlist ?? '').matchAll(/'([^']+)'/g)].map((match) => match[1]);
  });
  if (commandIds.length !== 18 || new Set(commandIds).size !== commandIds.length) {
    fail('Unable to read the expected eighteen unique commands from the automation allowlists');
  }
  return commandIds;
}

function fail(message) {
  throw new Error(`LLM asset validation failed: ${message}`);
}
