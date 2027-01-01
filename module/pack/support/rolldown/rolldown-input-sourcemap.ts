import { readFileSync } from 'node:fs';
import path from 'node:path';

import type { ExistingRawSourceMap, Plugin } from 'rolldown';

import { ManifestModuleUtil } from '@travetto/manifest';

const SOURCE_MAPPING_URL_PATTERN = /^\/\/# sourceMappingURL=([^\r\n]{1,512})\s{0,16}$/m;

/**
 * Load adjacent input sourcemaps referenced by compiled JS files so Rolldown chains mappings to original sources.
 */
export function inputSourceMapPlugin(enabled: boolean): Plugin {
  return {
    name: 'travetto-input-sourcemap',
    load(id) {
      if (!enabled || ManifestModuleUtil.getFileType(id) !== 'js') {
        return null;
      }

      let code: string;
      try {
        code = readFileSync(id, 'utf8');
      } catch {
        return null;
      }

      const match = code.match(SOURCE_MAPPING_URL_PATTERN);
      if (!match) {
        return null;
      }

      const mapReference = match[1].trim();
      if (!mapReference || mapReference.startsWith('data:')) {
        return null;
      }

      const mapPath = path.resolve(path.dirname(id), mapReference);
      let rawMap: ExistingRawSourceMap;
      try {
        rawMap = JSON.parse(readFileSync(mapPath, 'utf8'));
      } catch {
        return null;
      }

      if (!rawMap || !Array.isArray(rawMap.sources)) {
        return null;
      }

      const mapDirectory = path.dirname(mapPath);
      const sourceRoot = rawMap.sourceRoot ?? '';
      const map: ExistingRawSourceMap = {
        ...rawMap,
        sourceRoot: undefined,
        sources: rawMap.sources.map(source => (source ? path.resolve(mapDirectory, sourceRoot, source) : source))
      };

      const strippedCode = code.slice(0, match.index) + code.slice(match.index! + match[0].length);
      return { code: strippedCode, map };
    }
  };
}
