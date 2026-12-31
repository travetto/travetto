import Prism from 'prismjs';
import 'prismjs/components/prism-typescript';
import 'prismjs/components/prism-bash';

export type SupportedLanguage = 'typescript' | 'bash';

export function highlightCode(code: string, language: SupportedLanguage): string {
  const grammar = Prism.languages[language] ?? Prism.languages['typescript'];
  return Prism.highlight(code, grammar, language);
}
