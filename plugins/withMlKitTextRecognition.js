/* eslint-disable @typescript-eslint/no-require-imports */
/* global require, module */
const fs = require('fs');
const path = require('path');
const {
  createRunOncePlugin,
  withAppBuildGradle,
  withDangerousMod,
  withProjectBuildGradle,
} = require('expo/config-plugins');

const MLKIT_BUNDLED_DEPENDENCY = "implementation 'com.google.mlkit:text-recognition:16.0.1'";
const MLKIT_PACKAGE_NAME = '@react-native-ml-kit/text-recognition';
const MLKIT_ANDROID_NAMESPACE = 'com.rnmlkit.textrecognition';

/**
 * Ensures the Android app module explicitly declares the bundled Google ML Kit
 * Latin text recognition dependency (com.google.mlkit:text-recognition:16.0.1)
 * so recognition works immediately offline with zero Play Services download.
 */
function withBundledMlKitDependency(config) {
  return withAppBuildGradle(config, (modConfig) => {
    if (modConfig.modResults.language !== 'groovy') {
      return modConfig;
    }

    let contents = modConfig.modResults.contents;
    if (!contents.includes('com.google.mlkit:text-recognition:16.0.1')) {
      const dependenciesBlockPattern = /dependencies\s*\{/;
      if (dependenciesBlockPattern.test(contents)) {
        contents = contents.replace(
          dependenciesBlockPattern,
          `dependencies {\n    // Bundled Google ML Kit Latin text recognition model (100% offline, no Play Services download)\n    ${MLKIT_BUNDLED_DEPENDENCY}`,
        );
      } else {
        contents += `\ndependencies {\n    ${MLKIT_BUNDLED_DEPENDENCY}\n}\n`;
      }
      modConfig.modResults.contents = contents;
    }

    return modConfig;
  });
}

/**
 * Adds a defensive AGP 8+ namespace fallback in the root android/build.gradle
 * for @react-native-ml-kit/text-recognition.
 */
function withMlKitNamespaceFallback(config) {
  return withProjectBuildGradle(config, (modConfig) => {
    if (modConfig.modResults.language !== 'groovy') {
      return modConfig;
    }

    const marker = '// [withMlKitTextRecognition] AGP 8+ namespace guard';
    if (!modConfig.modResults.contents.includes(marker)) {
      const snippet = `
${marker}
subprojects { subproject ->
  if (subproject.name == 'react-native-ml-kit_text-recognition') {
    subproject.plugins.withId('com.android.library') {
      def androidExt = subproject.extensions.findByName('android')
      if (androidExt != null && (androidExt.namespace == null || androidExt.namespace.isEmpty())) {
        androidExt.namespace = '${MLKIT_ANDROID_NAMESPACE}'
      }
    }
  }
}
`;
      modConfig.modResults.contents += snippet;
    }

    return modConfig;
  });
}

/**
 * Patches @react-native-ml-kit/text-recognition@2.0.0 Android library metadata
 * during Expo prebuild so it compiles cleanly under AGP 8.12+ / Gradle 9:
 * 1. Declares `namespace 'com.rnmlkit.textrecognition'` in android/build.gradle
 * 2. Migrates deprecated `lintOptions {` to `lint {`
 * 3. Removes the forbidden `package="..."` attribute from library AndroidManifest.xml
 */
function withMlKitAgp8Compatibility(config) {
  return withDangerousMod(config, [
    'android',
    async (modConfig) => {
      let pkgJsonPath;
      try {
        pkgJsonPath = require.resolve(`${MLKIT_PACKAGE_NAME}/package.json`, {
          paths: [modConfig.modRequest.projectRoot],
        });
      } catch {
        return modConfig;
      }

      const pkgDir = path.dirname(pkgJsonPath);
      const libBuildGradlePath = path.join(pkgDir, 'android', 'build.gradle');
      const libManifestPath = path.join(
        pkgDir,
        'android',
        'src',
        'main',
        'AndroidManifest.xml',
      );

      if (fs.existsSync(libBuildGradlePath)) {
        let gradleContents = fs.readFileSync(libBuildGradlePath, 'utf8');
        let modified = false;

        if (!/namespace\s+['"]/.test(gradleContents)) {
          gradleContents = gradleContents.replace(
            /android\s*\{/,
            `android {\n    namespace '${MLKIT_ANDROID_NAMESPACE}'`,
          );
          modified = true;
        }

        if (gradleContents.includes('lintOptions {')) {
          gradleContents = gradleContents.replace('lintOptions {', 'lint {');
          modified = true;
        }

        if (modified) {
          fs.writeFileSync(libBuildGradlePath, gradleContents, 'utf8');
        }
      }

      if (fs.existsSync(libManifestPath)) {
        const manifestContents = fs.readFileSync(libManifestPath, 'utf8');
        const cleanedManifest = manifestContents.replace(
          /\s+package="com\.rnmlkit\.textrecognition"/g,
          '',
        );
        if (cleanedManifest !== manifestContents) {
          fs.writeFileSync(libManifestPath, cleanedManifest, 'utf8');
        }
      }

      return modConfig;
    },
  ]);
}

function withMlKitTextRecognition(config) {
  config = withBundledMlKitDependency(config);
  config = withMlKitNamespaceFallback(config);
  config = withMlKitAgp8Compatibility(config);
  return config;
}

module.exports = createRunOncePlugin(
  withMlKitTextRecognition,
  'withMlKitTextRecognition',
  '1.0.0',
);
