import { execFile } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { builtinModules } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import ts from 'typescript';

import { verifyDistributionNotices } from './distribution-notices.mjs';

const execFileAsync = promisify(execFile);
const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const repositoryRoot = dirname(scriptDirectory);
const fixtureDirectory = join(repositoryRoot, 'test', 'package-consumer');
const expectedPackageName = 'traces.gl';
const expectedHomepage = 'https://github.com/openai/traces.gl#readme';
const expectedBugsUrl = 'https://github.com/openai/traces.gl/issues';
const expectedKeywords = ['trace', 'chrome-trace', 'perfetto', 'deck.gl', 'visualization'];
const runtimeDependencyFields = ['dependencies', 'optionalDependencies', 'peerDependencies'];
const declarationModuleResolutionOptions = {
  allowImportingTsExtensions: true,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  resolvePackageJsonImports: true,
  resolveJsonModule: true,
};
const nodeBuiltinModuleSpecifiers = new Set(
  builtinModules.flatMap((specifier) =>
    specifier.startsWith('node:')
      ? [specifier, specifier.slice('node:'.length)]
      : [specifier, 'node:' + specifier],
  ),
);

/**
 * Creates a child environment that preserves npm's configured registry and disables lockfile writes.
 *
 * @param {NodeJS.ProcessEnv} environment Parent command environment.
 * @returns {NodeJS.ProcessEnv} Independent environment for the temporary consumer commands.
 */
export function createPackageConsumerNpmEnvironment(environment) {
  return {
    ...environment,
    npm_config_package_lock: 'false',
  };
}

/**
 * Rejects test and benchmark artifacts from npm's packed-file inventory.
 *
 * @param {unknown} files File inventory reported by npm pack.
 * @returns {void}
 */
export function assertNoPackedTestArtifacts(files) {
  assert(Array.isArray(files), 'npm pack reports its file inventory');
  for (const entry of files) {
    assert(typeof entry?.path === 'string', 'npm pack file inventory contains paths');
    assert(
      !/\.(?:test|spec|bench)\.(?:[cm]?[jt]sx?|d\.[cm]?ts)(?:\.map)?$/i.test(entry.path),
      'tarball excludes test and benchmark artifacts: ' + entry.path,
    );
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}

/**
 * Packs the package, validates the exact tarball, and proves it works in an isolated consumer.
 */
async function main() {
  const temporaryDirectory = await mkdtemp(join(tmpdir(), 'traces-gl-package-smoke-'));
  const packageOutputDirectory = join(temporaryDirectory, 'pack');
  const unpackDirectory = join(temporaryDirectory, 'unpack');
  const consumerDirectory = join(temporaryDirectory, 'consumer');

  try {
    await mkdir(packageOutputDirectory, { recursive: true });
    await mkdir(unpackDirectory, { recursive: true });
    await runCommand('npm', ['run', 'build', '--workspace', expectedPackageName], repositoryRoot);

    const packResult = await runCommand(
      'npm',
      [
        'pack',
        '--workspace',
        expectedPackageName,
        '--json',
        '--pack-destination',
        packageOutputDirectory,
      ],
      repositoryRoot,
    );
    const packedEntries = JSON.parse(packResult.stdout);
    assert(
      Array.isArray(packedEntries) && packedEntries.length === 1,
      'npm pack returned one tarball',
    );
    const packedEntry = packedEntries[0];
    assert(typeof packedEntry.filename === 'string', 'npm pack reported a tarball filename');
    assertNoPackedTestArtifacts(packedEntry.files);
    const tarballPath = join(packageOutputDirectory, packedEntry.filename);

    await runCommand('tar', ['-xzf', tarballPath, '-C', unpackDirectory], repositoryRoot);
    const unpackedPackageDirectory = join(unpackDirectory, 'package');
    const packedManifest = await readJson(join(unpackedPackageDirectory, 'package.json'));
    const packedReadme = await readFile(join(unpackedPackageDirectory, 'README.md'), 'utf8');
    const packageLicense = await readFile(join(unpackedPackageDirectory, 'LICENSE'), 'utf8');
    const repositoryLicense = await readFile(join(repositoryRoot, 'LICENSE'), 'utf8');

    assert(packedManifest.name === expectedPackageName, 'tarball package name is traces.gl');
    assert(packedManifest.private === true, 'package remains private before approval');
    assert(packedManifest.license === 'MIT', 'package declares MIT');
    assert(packedManifest.homepage === expectedHomepage, 'package homepage is public');
    assert(packedManifest.bugs?.url === expectedBugsUrl, 'package bugs URL is public');
    assert(
      JSON.stringify(packedManifest.keywords) === JSON.stringify(expectedKeywords),
      'package keywords stay restrained',
    );
    assert(
      Array.isArray(packedManifest.files) && packedManifest.files.includes('LICENSE'),
      'package files explicitly include LICENSE',
    );
    assert(
      packageLicense === repositoryLicense,
      'package LICENSE exactly matches repository LICENSE',
    );
    assert(
      !hasTarballBrokenReadmeLink(packedReadme),
      'package README links work outside the repository',
    );
    await assertFile(join(unpackedPackageDirectory, 'README.md'), 'tarball includes README');
    await assertFile(join(unpackedPackageDirectory, 'LICENSE'), 'tarball includes LICENSE');
    await assertFile(join(unpackedPackageDirectory, 'dist', 'styles.css'), 'tarball includes CSS');
    await verifyDistributionNotices(join(unpackedPackageDirectory, 'dist', 'notices'));

    const exportTargets = collectExportTargets(packedManifest.exports);
    assert(exportTargets.length > 0, 'package exposes public export targets');
    for (const target of exportTargets) {
      assert(target.startsWith('./'), 'export target ' + target + ' is package-relative');
      await assertFile(
        join(unpackedPackageDirectory, target.slice(2)),
        'export target exists: ' + target,
      );
    }
    assert(
      packedManifest.exports?.['./styles.css'] === './dist/styles.css',
      'CSS export points at the packaged stylesheet',
    );
    assertNoLocalRuntimeDependencies(packedManifest);

    await cp(fixtureDirectory, consumerDirectory, { recursive: true });
    const consumerManifestPath = join(consumerDirectory, 'package.json');
    const consumerManifest = await readJson(consumerManifestPath);
    const consumerTarballName = basename(tarballPath);
    await cp(tarballPath, join(consumerDirectory, consumerTarballName));
    consumerManifest.dependencies[expectedPackageName] = 'file:./' + consumerTarballName;
    await writeFile(consumerManifestPath, JSON.stringify(consumerManifest, null, 2) + '\n');

    const npmEnvironment = createPackageConsumerNpmEnvironment(process.env);
    await runCommand(
      'npm',
      ['install', '--ignore-scripts', '--no-audit', '--no-fund', '--package-lock=false'],
      consumerDirectory,
      npmEnvironment,
    );
    const installedPackageDirectory = join(consumerDirectory, 'node_modules', expectedPackageName);
    const declarationFiles = await collectDeclarationFiles(installedPackageDirectory);
    await assertPackedDeclarations(installedPackageDirectory, declarationFiles, packedManifest);
    assertPackedDeclarationGraphsTypecheck(
      installedPackageDirectory,
      packedManifest,
      declarationFiles,
    );
    await runCommand('npm', ['run', 'types:strict'], consumerDirectory, npmEnvironment);
    await runCommand('npm', ['run', 'build'], consumerDirectory, npmEnvironment);

    const evidence = {
      package: packedManifest.name + '@' + packedManifest.version,
      tarball: packedEntry.filename,
      packedFileCount: packedEntry.files?.length ?? null,
      exportsChecked: Object.keys(packedManifest.exports ?? {}),
      declarationFilesChecked: declarationFiles.length,
      runtimeDependencyCount: countRuntimeDependencies(packedManifest),
      registryPolicy: 'npm-configuration',
      consumerChecks: ['strict-types', 'vite-build'],
      noticeChecks: ['exact-canonical-bytes', 'retained-license-checksums', 'local-links'],
    };
    process.stdout.write(JSON.stringify(evidence) + '\n');
  } finally {
    if (process.env.TRACES_GL_PACKAGE_SMOKE_KEEP_TEMP !== '1') {
      await rm(temporaryDirectory, { force: true, recursive: true });
    }
  }
}

/**
 * Runs a command and retains output for assertions while surfacing failures with bounded context.
 *
 * @param {string} command Command name.
 * @param {string[]} args Command arguments.
 * @param {string} cwd Working directory.
 * @param {NodeJS.ProcessEnv | undefined} env Optional command environment.
 * @returns {Promise<{exitCode: number, stdout: string, stderr: string}>} Captured command output.
 */
async function runCommand(command, args, cwd, env) {
  const result = await runCommandAllowFailure(command, args, cwd, env);
  if (result.exitCode === 0) {
    return result;
  }
  const output = (result.stdout + '\n' + result.stderr).trim().slice(-8000);
  throw new Error(command + ' ' + args.join(' ') + ' failed' + (output ? ':\n' + output : ''));
}

/**
 * Runs a command while retaining a nonzero exit code for an explicit assertion.
 *
 * @param {string} command Command name.
 * @param {string[]} args Command arguments.
 * @param {string} cwd Working directory.
 * @param {NodeJS.ProcessEnv | undefined} env Optional command environment.
 * @returns {Promise<{exitCode: number, stdout: string, stderr: string}>} Captured command result.
 */
async function runCommandAllowFailure(command, args, cwd, env) {
  try {
    const result = await execFileAsync(command, args, {
      cwd,
      env,
      maxBuffer: 16 * 1024 * 1024,
    });
    return { exitCode: 0, ...result };
  } catch (error) {
    const stdout = typeof error?.stdout === 'string' ? error.stdout : '';
    const stderr = typeof error?.stderr === 'string' ? error.stderr : '';
    const exitCode = typeof error?.code === 'number' ? error.code : 1;
    return { exitCode, stdout, stderr };
  }
}

/**
 * Reads and parses a JSON file.
 *
 * @param {string} path JSON file path.
 * @returns {Promise<Record<string, any>>} Parsed object.
 */
async function readJson(path) {
  return JSON.parse(await readFile(path, 'utf8'));
}

/**
 * Asserts that a path exists as a regular file.
 *
 * @param {string} path Expected file path.
 * @param {string} message Assertion message.
 * @returns {Promise<void>} Resolves when the file exists.
 */
async function assertFile(path, message) {
  const file = await stat(path);
  assert(file.isFile(), message);
}

/**
 * Finds package-owned TypeScript declaration files recursively.
 *
 * @param {string} directory Directory to inspect.
 * @returns {Promise<string[]>} Absolute declaration file paths.
 */
async function collectDeclarationFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const declarations = [];
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules') {
        continue;
      }
      declarations.push(...(await collectDeclarationFiles(path)));
    } else if (entry.isFile() && isTypeScriptDeclarationFilePath(entry.name)) {
      declarations.push(path);
    }
  }
  return declarations;
}

/**
 * Returns whether one path names a TypeScript declaration file.
 *
 * Besides standard .d.ts, .d.mts, and .d.cts files, TypeScript recognizes
 * arbitrary-extension declarations such as theme.d.css.ts.
 *
 * @param {string} path Candidate file path.
 * @returns {boolean} Whether the path names a recognized declaration file.
 */
function isTypeScriptDeclarationFilePath(path) {
  return /\.d\.(?:[cm]?ts|[^/]+\.ts)$/u.test(path);
}

/**
 * Checks package-owned declarations for leaked local paths and missing relative targets.
 *
 * @param {string} packageDirectory Unpacked npm package directory.
 * @param {string[]} declarationFiles Packed declaration files.
 * @param {Record<string, any>} manifest Packed npm manifest.
 * @returns {Promise<void>} Resolves when every declaration import is package-safe.
 */
async function assertPackedDeclarations(packageDirectory, declarationFiles, manifest) {
  assert(declarationFiles.length > 0, 'tarball includes declaration files');
  for (const declarationFile of declarationFiles) {
    const declaration = await readFile(declarationFile, 'utf8');
    const sourceFile = createDeclarationSourceFile(declarationFile, declaration);
    assert(
      sourceFile.parseDiagnostics.length === 0,
      'declaration parses without diagnostics: ' + relative(packageDirectory, declarationFile),
    );
    for (const [
      specifier,
      resolutionMode,
      requiresTypeResolution,
    ] of collectDeclarationModuleSpecifiers(sourceFile)) {
      assert(
        !specifier.includes('node_modules/'),
        'declaration does not leak a node_modules path: ' +
          relative(packageDirectory, declarationFile),
      );
      assert(
        !specifier.startsWith('/') && !specifier.startsWith('file:'),
        'declaration does not leak an absolute path: ' +
          relative(packageDirectory, declarationFile),
      );
      if (specifier.startsWith('#')) {
        const resolution = resolveDeclarationImport(declarationFile, specifier, resolutionMode);
        const resolvedTarget = resolution?.resolvedFileName ?? null;
        if (resolvedTarget === null) {
          assert(
            !requiresTypeResolution,
            'declaration package import resolves: ' +
              specifier +
              ' in ' +
              relative(packageDirectory, declarationFile),
          );
          await assertConsumerSideEffectImportResolves(
            packageDirectory,
            manifest,
            specifier,
            resolutionMode,
            relative(packageDirectory, declarationFile),
          );
          continue;
        }
        if (isPathInsidePublishedPackageFiles(packageDirectory, resolvedTarget)) {
          assert(
            await isFile(resolvedTarget),
            'declaration package import resolves in package: ' + specifier,
          );
        } else {
          const packageName =
            resolution?.packageId?.name ?? getNodeModulesPackageName(resolvedTarget);
          assert(
            packageName !== null && isDeclaredRuntimeDependency(manifest, packageName),
            'declaration package import resolves to a packaged runtime, peer, or @types dependency: ' +
              specifier,
          );
        }
        continue;
      }
      if (!specifier.startsWith('.')) {
        if (nodeBuiltinModuleSpecifiers.has(specifier)) {
          assert(
            isDeclaredRuntimeDependency(manifest, '@types/node'),
            'declaration Node built-in import has a packaged @types/node dependency: ' +
              specifier +
              ' in ' +
              relative(packageDirectory, declarationFile),
          );
          continue;
        }
        const packageRoot = getBareSpecifierPackageRoot(specifier);
        const typesPackage = getTypesPackageName(packageRoot);
        assert(
          packageRoot === manifest.name ||
            isDeclaredRuntimeDependency(manifest, packageRoot) ||
            isDeclaredRuntimeDependency(manifest, typesPackage),
          'declaration bare import is a packaged runtime, peer, or @types dependency: ' +
            specifier +
            ' in ' +
            relative(packageDirectory, declarationFile),
        );
        if (requiresTypeResolution) {
          const resolution = resolveDeclarationImport(declarationFile, specifier, resolutionMode);
          const resolvedTarget = resolution?.resolvedFileName ?? null;
          assert(
            resolvedTarget !== null,
            'declaration bare import resolves for the consumer: ' +
              specifier +
              ' in ' +
              relative(packageDirectory, declarationFile),
          );
          if (packageRoot === manifest.name) {
            assert(
              isPathInsidePublishedPackageFiles(packageDirectory, resolvedTarget) &&
                (await isFile(resolvedTarget)),
              'declaration self import resolves in package: ' + specifier,
            );
          } else {
            const resolvedPackageName =
              resolution?.packageId?.name ?? getNodeModulesPackageName(resolvedTarget);
            assert(
              resolvedPackageName !== null &&
                isDeclaredRuntimeDependency(manifest, resolvedPackageName),
              'declaration bare import resolves from a packaged runtime, peer, or @types dependency: ' +
                specifier +
                ' in ' +
                relative(packageDirectory, declarationFile),
            );
          }
        } else {
          const resolution = resolveDeclarationImport(declarationFile, specifier, resolutionMode);
          const resolvedTarget = resolution?.resolvedFileName ?? null;
          if (resolvedTarget !== null) {
            if (packageRoot === manifest.name) {
              assert(
                isPathInsidePublishedPackageFiles(packageDirectory, resolvedTarget) &&
                  (await isFile(resolvedTarget)),
                'declaration self side-effect import resolves in package: ' + specifier,
              );
            } else {
              const resolvedPackageName =
                resolution?.packageId?.name ?? getNodeModulesPackageName(resolvedTarget);
              assert(
                resolvedPackageName !== null &&
                  isDeclaredRuntimeDependency(manifest, resolvedPackageName),
                'declaration bare side-effect import resolves from a packaged runtime, peer, or @types dependency: ' +
                  specifier +
                  ' in ' +
                  relative(packageDirectory, declarationFile),
              );
            }
          } else {
            await assertConsumerSideEffectImportResolves(
              packageDirectory,
              manifest,
              specifier,
              resolutionMode,
              relative(packageDirectory, declarationFile),
              packageRoot === manifest.name,
            );
          }
        }
        continue;
      }

      const target = resolve(dirname(declarationFile), specifier);
      assert(
        isPathInsideDirectory(packageDirectory, target),
        'declaration relative import stays in package: ' + specifier,
      );
      if (requiresTypeResolution) {
        const resolvedTarget =
          resolveDeclarationImport(declarationFile, specifier, resolutionMode)?.resolvedFileName ??
          null;
        assert(
          resolvedTarget !== null &&
            isPathInsidePublishedPackageFiles(packageDirectory, resolvedTarget) &&
            (await isFile(resolvedTarget)),
          'declaration relative import resolves in package: ' + specifier,
        );
      } else {
        const resolvedTarget =
          resolveDeclarationImport(declarationFile, specifier, resolutionMode)?.resolvedFileName ??
          null;
        if (resolvedTarget !== null) {
          assert(
            isPathInsidePublishedPackageFiles(packageDirectory, resolvedTarget) &&
              (await isFile(resolvedTarget)),
            'declaration side-effect import resolves in package: ' + specifier,
          );
        } else {
          assert(
            await isFile(target),
            'declaration side-effect import exists in package: ' + specifier,
          );
        }
      }
    }
    for (const directive of sourceFile.typeReferenceDirectives) {
      assertPackedTypeReference(
        packageDirectory,
        declarationFile,
        manifest,
        directive.fileName,
        relative(packageDirectory, declarationFile),
        directive.resolutionMode ?? sourceFile.impliedNodeFormat,
      );
    }
    for (const directive of sourceFile.libReferenceDirectives) {
      assertPackedLibReference(directive.fileName, relative(packageDirectory, declarationFile));
    }
    for (const directive of sourceFile.referencedFiles) {
      await assertPackedPathReference(packageDirectory, declarationFile, directive.fileName);
    }
  }
}

/**
 * Typechecks every published declaration graph, including conditional CJS and ESM branches.
 *
 * The representative consumer fixture proves the documented public entry points work. This
 * check independently compiles each declaration target named by the export map so one graph's
 * ambient declarations cannot mask semantic errors in another graph that the fixture does not
 * select. Every graph must pass with full dependency declaration checking.
 *
 * @param {string} packageDirectory Installed npm package directory.
 * @param {Record<string, any>} manifest Packed npm manifest.
 * @param {string[]} declarationFiles Package-owned declaration files in the tarball.
 * @returns {void}
 */
function assertPackedDeclarationGraphsTypecheck(packageDirectory, manifest, declarationFiles) {
  const declarationRoots = collectPublishedDeclarationRoots(
    packageDirectory,
    manifest,
    declarationFiles,
  );
  assert(declarationRoots.length > 0, 'package exposes published declaration targets');

  for (const declarationRoot of declarationRoots) {
    const program = ts.createProgram({
      rootNames: [declarationRoot],
      options: {
        ...declarationModuleResolutionOptions,
        jsx: ts.JsxEmit.ReactJSX,
        lib: ['lib.es2022.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts'],
        noEmit: true,
        skipLibCheck: false,
        strict: true,
        target: ts.ScriptTarget.ES2022,
        types: [],
      },
    });
    const diagnostics = ts.getPreEmitDiagnostics(program);

    assert(
      diagnostics.length === 0,
      'published declaration graph typechecks for ' +
        relative(packageDirectory, declarationRoot) +
        ': ' +
        formatDeclarationDiagnostic(packageDirectory, diagnostics[0]),
    );
  }
}

/**
 * Resolves every declaration graph named or implied by a public manifest entry point.
 *
 * Export maps may name declarations directly or only name a runtime file whose adjacent
 * declaration TypeScript finds by extension substitution. Resolving each concrete branch in
 * both import and require modes includes those implicit `.d.mts`, `.d.cts`, and `.d.ts` roots
 * without letting one public graph contribute ambient names to another. Top-level type fields
 * and typesVersions targets are included too, including wildcard targets matched against the
 * already-scanned package-owned declaration files.
 *
 * @param {string} packageDirectory Installed npm package directory.
 * @param {Record<string, any>} manifest Packed npm manifest.
 * @param {string[]} declarationFiles Package-owned declaration files in the tarball.
 * @returns {string[]} Absolute published declaration root paths.
 */
function collectPublishedDeclarationRoots(packageDirectory, manifest, declarationFiles) {
  const declarationRoots = new Set();
  const containingFile = join(packageDirectory, '__traces_gl_package_smoke__.d.ts');
  const exportTargets = [...new Set(collectExportTargets(manifest.exports))];

  for (const exportTarget of exportTargets) {
    if (!exportTarget.startsWith('./')) {
      continue;
    }
    if (isTypeScriptDeclarationFilePath(exportTarget)) {
      declarationRoots.add(join(packageDirectory, exportTarget.slice(2)));
    }
    if (!/\.(?:[cm]?js|jsx)$/u.test(exportTarget)) {
      continue;
    }
    for (const resolutionMode of [ts.ModuleKind.ESNext, ts.ModuleKind.CommonJS]) {
      const resolvedTarget =
        resolveDeclarationImport(containingFile, exportTarget, resolutionMode)?.resolvedFileName ??
        null;
      if (
        resolvedTarget !== null &&
        isTypeScriptDeclarationFilePath(resolvedTarget) &&
        isPathInsidePublishedPackageFiles(packageDirectory, resolvedTarget)
      ) {
        declarationRoots.add(resolvedTarget);
      }
    }
  }
  for (const manifestTypeEntryTargetLists of collectManifestTypeEntryTargetLists(manifest)) {
    for (const [typeEntryPattern, typeEntryTargets] of manifestTypeEntryTargetLists) {
      if (typeEntryPattern === null) {
        addDirectManifestTypeEntryRoots(packageDirectory, typeEntryTargets, declarationRoots);
      }
    }
    addTypesVersionsManifestTypeEntryRoots(
      packageDirectory,
      declarationFiles,
      manifestTypeEntryTargetLists.filter(([pattern]) => pattern !== null),
      declarationRoots,
    );
  }

  for (const declarationRoot of declarationRoots) {
    assert(
      isPathInsidePublishedPackageFiles(packageDirectory, declarationRoot) &&
        ts.sys.fileExists(declarationRoot),
      'published declaration root exists in package: ' +
        relative(packageDirectory, declarationRoot),
    );
  }
  return [...declarationRoots];
}

/**
 * Collects top-level TypeScript entry target lists from a package manifest.
 *
 * typesVersions preserves each ordered fallback array because TypeScript only
 * advances to the next target when the earlier target does not resolve.
 *
 * @param {Record<string, any>} manifest Packed npm manifest.
 * @returns {Array<Array<[string | null, string[]]>>} Direct-entry and version-range groups.
 */
function collectManifestTypeEntryTargetLists(manifest) {
  const targetListGroups = [];
  if (typeof manifest.typings === 'string') {
    targetListGroups.push([[null, [manifest.typings]]]);
  } else if (typeof manifest.types === 'string') {
    targetListGroups.push([[null, [manifest.types]]]);
  }
  if (typeof manifest.typesVersions !== 'object' || manifest.typesVersions === null) {
    return targetListGroups;
  }
  for (const [versionRange, versionMapping] of Object.entries(manifest.typesVersions)) {
    if (
      ts.VersionRange.tryParse(versionRange) === undefined ||
      typeof versionMapping !== 'object' ||
      versionMapping === null
    ) {
      continue;
    }
    const versionTargetLists = [];
    for (const [pattern, targetList] of Object.entries(versionMapping)) {
      if (!isValidTypesVersionsPattern(pattern) || !Array.isArray(targetList)) {
        continue;
      }
      const stringTargets = targetList.filter((target) => typeof target === 'string');
      if (stringTargets.length > 0) {
        versionTargetLists.push([pattern, stringTargets]);
      }
    }
    if (versionTargetLists.length > 0) {
      targetListGroups.push(versionTargetLists);
    }
  }
  return targetListGroups;
}

/**
 * Returns whether TypeScript can match one typesVersions mapping key.
 *
 * TypeScript ignores mapping keys with more than one wildcard.
 *
 * @param {string} pattern Package subpath mapping key.
 * @returns {boolean} Whether TypeScript can use the mapping key.
 */
function isValidTypesVersionsPattern(pattern) {
  const firstWildcardIndex = pattern.indexOf('*');
  return firstWildcardIndex === -1 || pattern.indexOf('*', firstWildcardIndex + 1) === -1;
}

/**
 * Adds roots from a direct types or typings manifest target.
 *
 * @param {string} packageDirectory Installed npm package directory.
 * @param {string[]} targets Direct package-relative type targets.
 * @param {Set<string>} declarationRoots Mutable published declaration root set.
 * @returns {void}
 */
function addDirectManifestTypeEntryRoots(packageDirectory, targets, declarationRoots) {
  for (const target of targets) {
    const matchingDeclarationFiles = resolveManifestTypeEntryTargetRoots(packageDirectory, target);
    if (matchingDeclarationFiles.length === 0) {
      continue;
    }
    addValidatedManifestTypeEntryRoots(
      packageDirectory,
      matchingDeclarationFiles,
      target,
      declarationRoots,
    );
    return;
  }
  assert(false, 'manifest type entry resolves to declaration files: ' + targets.join(', '));
}

/**
 * Adds roots selected by the current TypeScript typesVersions mapping.
 *
 * The candidate subpaths come from packed declaration aliases, while TypeScript's own
 * pattern matcher chooses exact-versus-wildcard precedence. Ordered target fallbacks are
 * then resolved independently for each matched substitution.
 *
 * @param {string} packageDirectory Installed npm package directory.
 * @param {string[]} declarationFiles Package-owned declaration files in the tarball.
 * @param {Array<[string | null, string[]]>} targetLists Mapping pattern and target-list pairs.
 * @param {Set<string>} declarationRoots Mutable published declaration root set.
 * @returns {void}
 */
function addTypesVersionsManifestTypeEntryRoots(
  packageDirectory,
  declarationFiles,
  targetLists,
  declarationRoots,
) {
  if (targetLists.length === 0) {
    return;
  }
  const paths = Object.fromEntries(targetLists);
  const pathPatterns = ts.tryParsePatterns(paths);
  const candidateSubpaths = collectTypesVersionsCandidateSubpaths(
    packageDirectory,
    declarationFiles,
    targetLists,
  );

  for (const subpath of candidateSubpaths) {
    const matchedPattern = ts.matchPatternOrExact(pathPatterns, subpath);
    assert(matchedPattern !== undefined, 'typesVersions candidate matches a mapping: ' + subpath);
    const matchedPatternText =
      typeof matchedPattern === 'string' ? matchedPattern : ts.patternText(matchedPattern);
    const targets = paths[matchedPatternText];
    assert(Array.isArray(targets), 'typesVersions mapping has target alternatives: ' + subpath);
    const substitution =
      typeof matchedPattern === 'string' ? null : ts.matchedText(matchedPattern, subpath);
    addResolvedTypesVersionsTargetRoots(
      packageDirectory,
      targets,
      substitution,
      subpath,
      declarationRoots,
    );
  }
}

/**
 * Collects concrete subpaths represented by packed typesVersions declaration targets.
 *
 * Wildcard targets derive substitutions from declaration aliases. A resolvable constant
 * target contributes one reserved representative subpath so its graph is still checked.
 *
 * @param {string} packageDirectory Installed npm package directory.
 * @param {string[]} declarationFiles Package-owned declaration files in the tarball.
 * @param {Array<[string | null, string[]]>} targetLists Mapping pattern and target-list pairs.
 * @returns {string[]} Concrete subpaths whose selected target graph should be checked.
 */
function collectTypesVersionsCandidateSubpaths(packageDirectory, declarationFiles, targetLists) {
  const candidateSubpaths = new Set();
  for (const [pattern, targets] of targetLists) {
    if (pattern === null) {
      continue;
    }
    if (!pattern.includes('*')) {
      candidateSubpaths.add(pattern);
      continue;
    }
    addTypesVersionsMappingKeyCandidates(
      packageDirectory,
      declarationFiles,
      pattern,
      candidateSubpaths,
    );
    for (const target of targets) {
      const targetPattern = normalizeManifestTypeEntryTarget(target);
      if (!targetPattern.includes('*')) {
        if (resolveManifestTypeEntryTargetRoots(packageDirectory, target).length > 0) {
          candidateSubpaths.add(
            replaceTypesVersionsPatternStar(pattern, '__traces_gl_package_smoke__'),
          );
        }
        continue;
      }
      const targetMatcher = createPackageTargetPattern(targetPattern);
      for (const declarationFile of declarationFiles) {
        for (const alias of getDeclarationResolutionAliases(packageDirectory, declarationFile)) {
          const match = targetMatcher.exec(alias);
          if (match !== null) {
            candidateSubpaths.add(replaceTypesVersionsPatternStar(pattern, match[1] ?? ''));
          }
        }
      }
    }
  }
  return [...candidateSubpaths];
}

/**
 * Adds packed declaration aliases shadowed by one wildcard typesVersions key.
 *
 * A broken mapping still overrides an otherwise resolvable package subpath, so
 * candidate discovery cannot depend only on successful mapped targets.
 *
 * @param {string} packageDirectory Installed npm package directory.
 * @param {string[]} declarationFiles Package-owned declaration files in the tarball.
 * @param {string} pattern One valid wildcard typesVersions mapping key.
 * @param {Set<string>} candidateSubpaths Mutable concrete subpath set.
 * @returns {void}
 */
function addTypesVersionsMappingKeyCandidates(
  packageDirectory,
  declarationFiles,
  pattern,
  candidateSubpaths,
) {
  const mappingMatcher = createPackageTargetPattern(pattern);
  for (const declarationFile of declarationFiles) {
    for (const alias of getDeclarationResolutionAliases(packageDirectory, declarationFile)) {
      if (mappingMatcher.test(alias)) {
        candidateSubpaths.add(alias);
      }
    }
  }
}

/**
 * Adds roots from the first typesVersions target that resolves for one subpath.
 *
 * @param {string} packageDirectory Installed npm package directory.
 * @param {string[]} targets Ordered package-relative fallback targets.
 * @param {string | null} substitution Matched wildcard text, or null for an exact mapping.
 * @param {string} subpath Matched package subpath used for assertion context.
 * @param {Set<string>} declarationRoots Mutable published declaration root set.
 * @returns {void}
 */
function addResolvedTypesVersionsTargetRoots(
  packageDirectory,
  targets,
  substitution,
  subpath,
  declarationRoots,
) {
  for (const target of targets) {
    const concreteTarget = substituteTypesVersionsTarget(target, substitution);
    const matchingDeclarationFiles = resolveManifestTypeEntryTargetRoots(
      packageDirectory,
      concreteTarget,
    );
    if (matchingDeclarationFiles.length === 0) {
      continue;
    }
    addValidatedManifestTypeEntryRoots(
      packageDirectory,
      matchingDeclarationFiles,
      concreteTarget,
      declarationRoots,
    );
    return;
  }
  assert(
    false,
    'manifest type entry alternatives resolve for subpath ' +
      JSON.stringify(subpath) +
      ' with substitution ' +
      formatTypesVersionsSubstitution(substitution) +
      ': ' +
      targets.join(', '),
  );
}

/**
 * Adds validated package-owned declaration roots to the published root set.
 *
 * @param {string} packageDirectory Installed npm package directory.
 * @param {string[]} matchingDeclarationFiles Resolved declaration file paths.
 * @param {string} target Concrete target used for assertion context.
 * @param {Set<string>} declarationRoots Mutable published declaration root set.
 * @returns {void}
 */
function addValidatedManifestTypeEntryRoots(
  packageDirectory,
  matchingDeclarationFiles,
  target,
  declarationRoots,
) {
  for (const declarationFile of matchingDeclarationFiles) {
    assert(
      isTypeScriptDeclarationFilePath(declarationFile) &&
        isPathInsidePublishedPackageFiles(packageDirectory, declarationFile) &&
        ts.sys.fileExists(declarationFile),
      'manifest type entry resolves in package: ' + target,
    );
    declarationRoots.add(declarationFile);
  }
}

/**
 * Replaces the wildcard in one typesVersions mapping key, including an empty match.
 *
 * @param {string} pattern One valid typesVersions mapping key.
 * @param {string} substitution Matched wildcard text.
 * @returns {string} Concrete package subpath.
 */
function replaceTypesVersionsPatternStar(pattern, substitution) {
  return pattern.replace('*', substitution);
}

/**
 * Applies TypeScript's first-wildcard-only typesVersions target substitution.
 *
 * @param {string} target Package-relative type target.
 * @param {string | null} substitution Matched wildcard text, or null for an exact mapping.
 * @returns {string} Concrete target that TypeScript attempts to resolve.
 */
function substituteTypesVersionsTarget(target, substitution) {
  return substitution === null ? target : target.replace('*', substitution);
}

/**
 * Formats one wildcard substitution for a bounded assertion message.
 *
 * @param {string | null} substitution Matched wildcard text, or null for an exact mapping.
 * @returns {string} Human-readable substitution label.
 */
function formatTypesVersionsSubstitution(substitution) {
  return substitution === null ? '<exact>' : JSON.stringify(substitution);
}

/**
 * Resolves one concrete TypeScript manifest target.
 *
 * @param {string} packageDirectory Installed npm package directory.
 * @param {string} target Concrete package-relative type target.
 * @returns {string[]} Matching declaration file paths.
 */
function resolveManifestTypeEntryTargetRoots(packageDirectory, target) {
  return resolveManifestTypeEntryRoots(packageDirectory, normalizeManifestTypeEntryTarget(target));
}

/**
 * Normalizes one package-relative manifest type target for matching and resolution.
 *
 * @param {string} target Package-relative type target.
 * @returns {string} Slash-normalized target without a leading ./ prefix.
 */
function normalizeManifestTypeEntryTarget(target) {
  const packageRelativeTarget = target.startsWith('./') ? target.slice(2) : target;
  return packageRelativeTarget.replaceAll('\\', '/');
}

/**
 * Returns package-relative aliases through which TypeScript can resolve one declaration file.
 *
 * @param {string} packageDirectory Installed npm package directory.
 * @param {string} declarationFile Package-owned declaration file path.
 * @returns {string[]} Literal, extensionless, runtime-extension, and directory aliases.
 */
function getDeclarationResolutionAliases(packageDirectory, declarationFile) {
  const relativePath = relative(packageDirectory, declarationFile).replaceAll('\\', '/');
  const aliases = new Set([relativePath]);
  const declarationSuffix = relativePath.match(/\.d\.(?:ts|mts|cts)$/u)?.[0] ?? null;
  if (declarationSuffix === null) {
    const arbitraryExtensionMatch = relativePath.match(/\.d\.([^/]+)\.ts$/u);
    if (arbitraryExtensionMatch !== null) {
      const arbitraryExtensionBasePath = relativePath.slice(0, -arbitraryExtensionMatch[0].length);
      aliases.add(arbitraryExtensionBasePath + '.' + arbitraryExtensionMatch[1]);
    }
    return [...aliases];
  }
  const extensionlessPath = relativePath.slice(0, -declarationSuffix.length);
  if (declarationSuffix === '.d.ts') {
    aliases.add(extensionlessPath);
    aliases.add(extensionlessPath + '.js');
    aliases.add(extensionlessPath + '.jsx');
    aliases.add(extensionlessPath + '.ts');
    aliases.add(extensionlessPath + '.tsx');
    if (extensionlessPath === 'index' || extensionlessPath.endsWith('/index')) {
      aliases.add(dirname(extensionlessPath).replaceAll('\\', '/'));
    }
  } else if (declarationSuffix === '.d.mts') {
    aliases.add(extensionlessPath + '.mjs');
    aliases.add(extensionlessPath + '.mts');
  } else {
    aliases.add(extensionlessPath + '.cjs');
    aliases.add(extensionlessPath + '.cts');
  }
  return [...aliases];
}

/**
 * Resolves a concrete manifest type target with TypeScript file and directory semantics.
 *
 * @param {string} packageDirectory Installed npm package directory.
 * @param {string} targetPattern Package-relative target without wildcards.
 * @returns {string[]} Resolved declaration file paths.
 */
function resolveManifestTypeEntryRoots(packageDirectory, targetPattern) {
  const containingFile = join(packageDirectory, '__traces_gl_package_smoke__.d.ts');
  const specifier = './' + targetPattern;
  const declarationRoots = new Set();
  for (const resolutionMode of [ts.ModuleKind.ESNext, ts.ModuleKind.CommonJS]) {
    const resolvedTarget =
      resolveDeclarationImport(containingFile, specifier, resolutionMode)?.resolvedFileName ?? null;
    if (resolvedTarget !== null) {
      declarationRoots.add(resolvedTarget);
    }
  }
  return [...declarationRoots];
}

/**
 * Creates a regular expression for one package-relative wildcard type target.
 *
 * TypeScript substitutes only the first wildcard in a typesVersions target.
 * The first wildcard is captured; any later wildcard is a literal *, not another match.
 *
 * @param {string} pattern Package-relative target with zero or more wildcard characters.
 * @returns {RegExp} Anchored regular expression for declaration-file paths.
 */
function createPackageTargetPattern(pattern) {
  const regexSpecialCharacters = new Set([
    '\\',
    '^',
    '$',
    '.',
    '+',
    '?',
    '(',
    ')',
    '[',
    ']',
    '{',
    '}',
    '|',
  ]);
  let escapedPattern = '';
  let hasSubstitutedWildcard = false;
  for (const character of pattern) {
    if (character === '*') {
      escapedPattern += hasSubstitutedWildcard ? '\\*' : '(.*)';
      hasSubstitutedWildcard = true;
    } else if (regexSpecialCharacters.has(character)) {
      escapedPattern += '\\' + character;
    } else {
      escapedPattern += character;
    }
  }
  return new RegExp('^' + escapedPattern + '$', 'u');
}

/**
 * Formats one declaration diagnostic for a bounded package-smoke assertion message.
 *
 * @param {string} packageDirectory Installed npm package directory.
 * @param {ts.Diagnostic | undefined} diagnostic TypeScript compiler diagnostic.
 * @returns {string} Compact package-relative diagnostic description.
 */
function formatDeclarationDiagnostic(packageDirectory, diagnostic) {
  if (diagnostic === undefined) {
    return 'unknown diagnostic';
  }
  const fileName = diagnostic.file?.fileName;
  const location =
    fileName === undefined
      ? '<global>'
      : relative(packageDirectory, fileName) +
        (diagnostic.start === undefined
          ? ''
          : ':' + String(diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start).line + 1));
  const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, ' ');
  return location + ' TS' + String(diagnostic.code) + ': ' + message;
}

/**
 * Checks one triple-slash type reference against published dependencies.
 *
 * @param {string} packageDirectory Installed npm package directory.
 * @param {string} declarationFile Absolute declaration file that owns the reference.
 * @param {Record<string, any>} manifest Packed npm manifest.
 * @param {string} referenceName Triple-slash type reference name.
 * @param {string} declarationPath Package-relative declaration path.
 * @param {ts.ResolutionMode} resolutionMode Import-versus-require condition for the reference.
 * @returns {void}
 */
function assertPackedTypeReference(
  packageDirectory,
  declarationFile,
  manifest,
  referenceName,
  declarationPath,
  resolutionMode,
) {
  const packageRoot = getBareSpecifierPackageRoot(referenceName);
  const typesPackage = getTypesPackageName(packageRoot);
  assert(
    packageRoot === manifest.name ||
      isDeclaredRuntimeDependency(manifest, packageRoot) ||
      isDeclaredRuntimeDependency(manifest, typesPackage),
    'declaration type reference is a packaged runtime, peer, or @types dependency: ' +
      referenceName +
      ' in ' +
      declarationPath,
  );
  const resolution = resolveDeclarationTypeReference(
    declarationFile,
    referenceName,
    resolutionMode,
  );
  const resolvedFileName = resolution?.resolvedFileName ?? null;
  assert(
    resolvedFileName !== null,
    'declaration type reference resolves for the consumer: ' +
      referenceName +
      ' in ' +
      declarationPath,
  );
  if (isPathInsidePublishedPackageFiles(packageDirectory, resolvedFileName)) {
    assert(
      ts.sys.fileExists(resolvedFileName),
      'declaration type reference resolves in package: ' + referenceName,
    );
    return;
  }
  const resolvedPackageName =
    resolution?.packageId?.name ?? getNodeModulesPackageName(resolvedFileName);
  assert(
    resolvedPackageName !== null && isDeclaredRuntimeDependency(manifest, resolvedPackageName),
    'declaration type reference resolves from a packaged runtime, peer, or @types dependency: ' +
      referenceName +
      ' in ' +
      declarationPath,
  );
}

/**
 * Checks one triple-slash lib reference against TypeScript's bundled library catalog.
 *
 * @param {string} referenceName Triple-slash lib reference name.
 * @param {string} declarationPath Package-relative declaration path.
 * @returns {void}
 */
function assertPackedLibReference(referenceName, declarationPath) {
  const libraryFileName = ts.libMap.get(referenceName.toLowerCase()) ?? null;
  const libraryDirectory = dirname(ts.getDefaultLibFilePath(declarationModuleResolutionOptions));
  assert(
    libraryFileName !== null && ts.sys.fileExists(join(libraryDirectory, libraryFileName)),
    'declaration lib reference resolves for the consumer: ' +
      referenceName +
      ' in ' +
      declarationPath,
  );
}

/**
 * Checks one triple-slash path reference against packed files.
 *
 * @param {string} packageDirectory Unpacked npm package directory.
 * @param {string} declarationFile Absolute declaration file path.
 * @param {string} referencePath Triple-slash path reference.
 * @returns {Promise<void>} Resolves when the referenced file stays in the package and exists.
 */
async function assertPackedPathReference(packageDirectory, declarationFile, referencePath) {
  const target = resolve(dirname(declarationFile), referencePath);
  assert(
    isPathInsideDirectory(packageDirectory, target),
    'declaration path reference stays in package: ' + referencePath,
  );
  assert(await isFile(target), 'declaration path reference resolves in package: ' + referencePath);
}

/**
 * Returns the npm package name from one bare module specifier.
 *
 * @param {string} specifier Bare module specifier.
 * @returns {string} Unscoped name or scoped package root.
 */
function getBareSpecifierPackageRoot(specifier) {
  const segments = specifier.split('/');
  return specifier.startsWith('@') && segments.length >= 2
    ? segments.slice(0, 2).join('/')
    : segments[0];
}

/**
 * Returns the DefinitelyTyped package name for one npm package root.
 *
 * @param {string} packageName Unscoped or scoped npm package root.
 * @returns {string} Matching DefinitelyTyped package name.
 */
function getTypesPackageName(packageName) {
  if (!packageName.startsWith('@')) {
    return '@types/' + packageName;
  }
  const segments = packageName.slice(1).split('/');
  return segments.length >= 2
    ? '@types/' + segments.slice(0, 2).join('__')
    : '@types/' + packageName.slice(1);
}

/**
 * Returns the innermost npm package name that owns one resolved node_modules path.
 *
 * @param {string} path Resolved declaration path.
 * @returns {string | null} Owning unscoped or scoped package name, if any.
 */
function getNodeModulesPackageName(path) {
  const normalizedPath = path.replaceAll('\\', '/');
  const nodeModulesSegments = normalizedPath.split('/node_modules/');
  const nodeModulesPath = nodeModulesSegments.at(-1) ?? '';
  if (nodeModulesSegments.length < 2 || nodeModulesPath.length === 0) {
    return null;
  }
  const segments = nodeModulesPath.split('/');
  if (segments[0]?.startsWith('@')) {
    return segments.length >= 2 ? segments.slice(0, 2).join('/') : null;
  }
  return segments[0] || null;
}

/**
 * Returns whether an npm package is available to published consumers.
 *
 * @param {Record<string, any>} manifest Packed npm manifest.
 * @param {string} packageName npm package name.
 * @returns {boolean} Whether the name is declared as a runtime or peer dependency.
 */
function isDeclaredRuntimeDependency(manifest, packageName) {
  return runtimeDependencyFields.some(
    (field) =>
      typeof manifest[field] === 'object' &&
      manifest[field] !== null &&
      Object.prototype.hasOwnProperty.call(manifest[field], packageName),
  );
}

/**
 * Parses one packed TypeScript declaration file.
 *
 * @param {string} declarationFile Absolute declaration file path.
 * @param {string} declaration Declaration source.
 * @returns {ts.SourceFile} Parsed declaration source file.
 */
function createDeclarationSourceFile(declarationFile, declaration) {
  const impliedNodeFormat = ts.getImpliedNodeFormatForFile(
    declarationFile,
    undefined,
    ts.sys,
    declarationModuleResolutionOptions,
  );
  return ts.createSourceFile(
    declarationFile,
    declaration,
    {
      impliedNodeFormat,
      languageVersion: ts.ScriptTarget.Latest,
    },
    true,
    ts.ScriptKind.TS,
  );
}

/**
 * Collects static, type-query, and module-augmentation specifiers from one declaration file.
 *
 * @param {ts.SourceFile} sourceFile Parsed declaration source file.
 * @returns {Array<[string, ts.ResolutionMode, boolean]>} Specifiers, modes, and type needs.
 */
function collectDeclarationModuleSpecifiers(sourceFile) {
  const specifiers = new Map();

  visit(sourceFile);
  return [...specifiers.values()];

  /**
   * Records one module specifier with the mode TypeScript uses at its usage site.
   *
   * @param {ts.StringLiteralLike} literal Module-specifier literal.
   * @param {ts.ResolutionMode} fallbackMode Mode to use when syntax has no override.
   * @param {boolean} requiresTypeResolution Whether TypeScript must resolve the module for types.
   * @returns {void}
   */
  function addSpecifier(literal, fallbackMode, requiresTypeResolution) {
    const resolutionMode =
      ts.getModeForUsageLocation(sourceFile, literal, declarationModuleResolutionOptions) ??
      fallbackMode ??
      sourceFile.impliedNodeFormat;
    const key = String(resolutionMode ?? 'default') + '\0' + literal.text;
    const existing = specifiers.get(key);
    if (existing === undefined || requiresTypeResolution) {
      specifiers.set(key, [literal.text, resolutionMode, requiresTypeResolution]);
    }
  }

  /**
   * Visits declaration syntax and records only real module-specifier nodes.
   *
   * @param {ts.Node} node Declaration syntax node.
   * @returns {void}
   */
  function visit(node) {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier !== undefined &&
      ts.isStringLiteralLike(node.moduleSpecifier)
    ) {
      addSpecifier(
        node.moduleSpecifier,
        undefined,
        ts.isExportDeclaration(node) || node.importClause !== undefined,
      );
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      const literal = node.argument.literal;
      if (ts.isStringLiteralLike(literal)) {
        addSpecifier(literal, undefined, true);
      }
    } else if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference) &&
      node.moduleReference.expression !== undefined &&
      ts.isStringLiteralLike(node.moduleReference.expression)
    ) {
      addSpecifier(node.moduleReference.expression, ts.ModuleKind.CommonJS, true);
    } else if (
      ts.isModuleDeclaration(node) &&
      ts.isStringLiteralLike(node.name) &&
      (node.name.text.startsWith('.') || ts.isExternalModule(sourceFile))
    ) {
      addSpecifier(node.name, undefined, true);
    }
    ts.forEachChild(node, visit);
  }
}

/**
 * Returns whether a candidate path stays within an unpacked package directory.
 *
 * @param {string} directory Package directory.
 * @param {string} path Candidate path.
 * @returns {boolean} Whether the path is contained by the package directory.
 */
function isPathInsideDirectory(directory, path) {
  const pathFromDirectory = relative(directory, path);
  return (
    pathFromDirectory !== '..' &&
    !pathFromDirectory.startsWith('../') &&
    !isAbsolute(pathFromDirectory)
  );
}

/**
 * Returns whether a resolved path is package-owned rather than a nested dependency.
 *
 * @param {string} packageDirectory Installed npm package directory.
 * @param {string} path Resolved declaration target path.
 * @returns {boolean} Whether the path belongs to published package files.
 */
function isPathInsidePublishedPackageFiles(packageDirectory, path) {
  return (
    isPathInsideDirectory(packageDirectory, path) &&
    !isPathInsideDirectory(join(packageDirectory, 'node_modules'), path)
  );
}

/**
 * Resolves one declaration import with the consumer fixture's TypeScript semantics.
 *
 * @param {string} declarationFile Absolute declaration file that owns the import.
 * @param {string} specifier Module specifier from the declaration.
 * @param {ts.ResolutionMode} resolutionMode Import-versus-require condition for the usage.
 * @returns {ts.ResolvedModule | null} Resolved module, or null when unresolved.
 */
function resolveDeclarationImport(declarationFile, specifier, resolutionMode) {
  const resolution = ts.resolveModuleName(
    specifier,
    declarationFile,
    declarationModuleResolutionOptions,
    ts.sys,
    undefined,
    undefined,
    resolutionMode,
  );
  return resolution.resolvedModule ?? null;
}

/**
 * Resolves one triple-slash type reference with the consumer fixture's TypeScript semantics.
 *
 * @param {string} declarationFile Absolute declaration file that owns the reference.
 * @param {string} referenceName Triple-slash type reference name.
 * @param {ts.ResolutionMode} resolutionMode Import-versus-require condition for the reference.
 * @returns {ts.ResolvedTypeReferenceDirective | null} Resolved directive, or null when unresolved.
 */
function resolveDeclarationTypeReference(declarationFile, referenceName, resolutionMode) {
  const resolution = ts.resolveTypeReferenceDirective(
    referenceName,
    declarationFile,
    declarationModuleResolutionOptions,
    ts.sys,
    undefined,
    undefined,
    resolutionMode,
  );
  return resolution.resolvedTypeReferenceDirective ?? null;
}

/**
 * Resolves one bare side-effect import with the package consumer's runtime conditions.
 *
 * @param {string} packageDirectory Installed npm package directory.
 * @param {Record<string, any>} manifest Packed npm manifest.
 * @param {string} specifier Bare side-effect import specifier.
 * @param {ts.ResolutionMode} resolutionMode Import-versus-require condition for the usage.
 * @param {string} declarationPath Package-relative declaration path.
 * @param {boolean} [mustStayInPackage] Whether the runtime target must stay package-owned.
 * @returns {Promise<void>} Resolves when the complete package subpath is available.
 */
async function assertConsumerSideEffectImportResolves(
  packageDirectory,
  manifest,
  specifier,
  resolutionMode,
  declarationPath,
  mustStayInPackage = false,
) {
  const resolver =
    resolutionMode === ts.ModuleKind.CommonJS
      ? "import { createRequire } from 'node:module'; process.stdout.write(createRequire(process.cwd() + '/package.json').resolve(process.argv[1]));"
      : "import { fileURLToPath } from 'node:url'; process.stdout.write(fileURLToPath(import.meta.resolve(process.argv[1])));";
  const resolutionArgs =
    resolutionMode === ts.ModuleKind.CommonJS
      ? ['--input-type=module', '--eval', resolver, specifier]
      : ['--conditions=browser', '--input-type=module', '--eval', resolver, specifier];
  const result = await runCommandAllowFailure('node', resolutionArgs, packageDirectory);
  const resolvedTarget = result.stdout.trim();
  assert(
    result.exitCode === 0 && resolvedTarget.length > 0 && (await isFile(resolvedTarget)),
    'declaration bare side-effect import resolves for the consumer: ' +
      specifier +
      ' in ' +
      declarationPath,
  );
  if (mustStayInPackage) {
    assert(
      isPathInsidePublishedPackageFiles(packageDirectory, resolvedTarget),
      'declaration package side-effect import stays in package: ' +
        specifier +
        ' in ' +
        declarationPath,
    );
    return;
  }
  if (!isPathInsidePublishedPackageFiles(packageDirectory, resolvedTarget)) {
    const resolvedPackageName = getNodeModulesPackageName(resolvedTarget);
    assert(
      resolvedPackageName !== null && isDeclaredRuntimeDependency(manifest, resolvedPackageName),
      'declaration bare side-effect import resolves from a packaged runtime, peer, or @types dependency: ' +
        specifier +
        ' in ' +
        declarationPath,
    );
  }
}

/**
 * Returns whether a path exists as a regular file.
 *
 * @param {string} path Candidate file path.
 * @returns {Promise<boolean>} Whether the file exists.
 */
async function isFile(path) {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

/**
 * Collects every string target nested in a package exports map.
 *
 * @param {unknown} value Export map value.
 * @returns {string[]} Package-relative target paths.
 */
function collectExportTargets(value) {
  if (typeof value === 'string') {
    return [value];
  }
  if (!value || typeof value !== 'object') {
    return [];
  }
  return Object.values(value).flatMap(collectExportTargets);
}

/**
 * Rejects repository-relative README links that break after npm installation.
 *
 * @param {string} readme Packaged README contents.
 * @returns {boolean} Whether a broken repository-relative link was found.
 */
function hasTarballBrokenReadmeLink(readme) {
  return /\]\((?:\.\.\/|\.\/docs\/)/.test(readme);
}

/**
 * Rejects workspace and local-file protocols from runtime dependency fields.
 *
 * @param {Record<string, any>} manifest Packed package metadata.
 * @returns {void}
 */
function assertNoLocalRuntimeDependencies(manifest) {
  for (const field of runtimeDependencyFields) {
    for (const [name, version] of Object.entries(manifest[field] ?? {})) {
      assert(
        typeof version === 'string' && !/^(?:workspace:|file:)/.test(version),
        field + '.' + name + ' does not use a workspace or file protocol',
      );
    }
  }
}

/**
 * Counts distinct runtime dependency declarations in the packed manifest.
 *
 * @param {Record<string, any>} manifest Packed package metadata.
 * @returns {number} Number of declarations.
 */
function countRuntimeDependencies(manifest) {
  return runtimeDependencyFields.reduce(
    (count, field) => count + Object.keys(manifest[field] ?? {}).length,
    0,
  );
}

/**
 * Throws when an expected packaging property is false.
 *
 * @param {unknown} condition Assertion condition.
 * @param {string} message Human-readable failure message.
 * @returns {asserts condition} Returns when the condition is truthy.
 */
function assert(condition, message) {
  if (!condition) {
    throw new Error('Package smoke assertion failed: ' + message);
  }
}
