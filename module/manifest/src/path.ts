import nativePath from 'node:path';

const toPosix = (file: string): string => file.replaceAll('\\', '/');

/**
 * Minimal POSIX-normalizing path helpers for manifest, compiler, and transformer paths
 */
export const path = {
  toPosix,
  relative: (from: string, to: string): string => toPosix(nativePath.relative(from, to)),
  resolve: (...parts: string[]): string => toPosix(nativePath.resolve(...parts))
};
