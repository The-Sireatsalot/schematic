import { useState } from 'react';
import { ChevronDown, ChevronRight, FileCode2, Plus, Trash2 } from 'lucide-react';
import { languageInfo } from '../languages';
import { useActiveProject, useAppStore } from '../store';

const PLACEHOLDERS: Record<string, string> = {
  python: 'import math',
  javascript: 'import { thing } from "./thing";',
  typescript: 'import type { Thing } from "./thing";',
  csharp: 'using System.Text;',
  java: 'import java.util.List;',
  cpp: '#include <vector>',
  go: 'import "strings"',
  rust: 'use std::collections::HashMap;',
};

/**
 * Header lines are user code: they are preserved per language and emitted
 * verbatim above generated source. Showing them keeps a shared project file
 * from hiding anything in an import block nobody reads.
 */
export function DirectivesBar() {
  const project = useActiveProject();
  const setDirectives = useAppStore((s) => s.setDirectives);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const lines = project.directives?.[project.targetLanguage] ?? [];
  const language = languageInfo(project.targetLanguage);

  const update = (next: string[]) => setDirectives(next);

  return (
    <div className="directives-bar">
      <button
        type="button"
        className="directives-toggle"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
      >
        {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        <FileCode2 size={12} />
        <span>Header</span>
        <span className="directives-lang">{language.label}</span>
        <span className="directives-count">
          {lines.length === 0 ? 'none' : `${lines.length} line${lines.length === 1 ? '' : 's'}`}
        </span>
      </button>

      {open && (
        <div className="directives-body">
          {lines.length === 0 && (
            <span className="directives-empty">
              No imports yet. Lines added here are emitted above your code, unchanged.
            </span>
          )}
          {lines.map((line, index) => (
            <div className="directive-row" key={`${index}:${line}`}>
              <input
                className="directive-input"
                value={line}
                aria-label={`Header line ${index + 1}`}
                spellCheck={false}
                onChange={(event) => update(lines.map((current, i) => (i === index ? event.target.value : current)))}
              />
              <button
                type="button"
                className="row-action danger"
                title="Remove line"
                onClick={() => update(lines.filter((_, i) => i !== index))}
              >
                <Trash2 size={11} />
              </button>
            </div>
          ))}
          <form
            className="directive-add"
            onSubmit={(event) => {
              event.preventDefault();
              const value = draft.trim();
              if (!value) return;
              update([...lines, value]);
              setDraft('');
            }}
          >
            <input
              className="directive-input"
              value={draft}
              placeholder={PLACEHOLDERS[project.targetLanguage] ?? 'Header lines for this target…'}
              aria-label="Add header line"
              spellCheck={false}
              onChange={(event) => setDraft(event.target.value)}
            />
            <button className="mini-add" type="submit" title="Add line">
              <Plus size={12} />
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
