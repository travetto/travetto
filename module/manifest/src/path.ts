/**
 * Normalize a file path to use POSIX forward slashes
 */
export const toPosix = (file: string): string => file.replaceAll('\\', '/');
