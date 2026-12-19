import { cpp } from '@codemirror/lang-cpp';
import { go } from '@codemirror/lang-go';
import { java } from '@codemirror/lang-java';
import { javascript } from '@codemirror/lang-javascript';
import { python } from '@codemirror/lang-python';
import { rust } from '@codemirror/lang-rust';
import { StreamLanguage } from '@codemirror/language';
import type { Extension } from '@codemirror/state';
import { csharp, dart, kotlin } from '@codemirror/legacy-modes/mode/clike';
import type { LanguageId } from '../types';

export function languageExtension(language: LanguageId): Extension {
  switch (language) {
    case 'python':
      return python();
    case 'javascript':
      return javascript({ jsx: false });
    case 'typescript':
      return javascript({ jsx: false, typescript: true });
    case 'csharp':
      return StreamLanguage.define(csharp);
    case 'java':
      return java();
    case 'cpp':
      return cpp();
    case 'go':
      return go();
    case 'rust':
      return rust();
    case 'kotlin':
      return StreamLanguage.define(kotlin);
    case 'dart':
      return StreamLanguage.define(dart);
    case 'swift':
      return java();
    case 'arduino':
      return cpp();
  }
}
