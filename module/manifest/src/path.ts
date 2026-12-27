import nativePath from 'node:path';

const toPosix = (file: string): string => file.replaceAll('\\', '/');

/**
 * Minimal POSIX-normalizing path helpers for manifest, compiler, and transformer paths
 */
export const path = {
  toPosix,
  basename: (file: string, suffix?: string): string => nativePath.basename(toPosix(file), suffix),
  dirname: (file: string): string => toPosix(nativePath.dirname(file)),
  extname: (file: string): string => nativePath.extname(toPosix(file)),
  isAbsolute: (file: string): boolean => nativePath.isAbsolute(file),
  join: (...parts: string[]): string => toPosix(nativePath.join(...parts)),
  normalize: (file: string): string => toPosix(nativePath.normalize(file)),
  relative: (from: string, to: string): string => toPosix(nativePath.relative(from, to)),
  resolve: (...parts: string[]): string => toPosix(nativePath.resolve(...parts))
};
