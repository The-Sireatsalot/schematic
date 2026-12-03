import { AlertCircle, CheckCircle2, Code2, FileCode2, RotateCcw, Wand2 } from 'lucide-react';
import type { CompileOutput } from '../types';
import { isImportableLanguage, languageInfo } from '../languages';
import { useActiveProject, useAppStore } from '../store';
import { CodeEditor } from '../editor/CodeEditor';
import { classNames } from '../util';

interface Props {
  compiled: CompileOutput;
}

export function SourceMode({ compiled }: Props) {
  const project = useActiveProject();
  const sourceDraft = useAppStore((s) => s.sourceDraft);
  const sourceBase = useAppStore((s) => s.sourceBase);
  const sourceIssues = useAppStore((s) => s.sourceIssues);
  const setSourceDraft = useAppStore((s) => s.setSourceDraft);
  const revertSource = useAppStore((s) => s.revertSource);
  const applySource = useAppStore((s) => s.applySource);
  const language = languageInfo(project.targetLanguage);
  const importable = isImportableLanguage(project.targetLanguage);
  const dirty = sourceDraft !== sourceBase;
  const errors = sourceIssues.filter((i) => i.severity === 'error');

  return (
    <main className="source-mode">
      <div className="source-toolbar">
        <div className="source-file">
          <span className="source-file-icon">
            <FileCode2 size={16} />
          </span>
          <div>
            <div className="source-file-title">
              {language.filename}
              {dirty && <span className="dirty-dot" title="Edited source" />}
            </div>
            <div className="source-file-sub">
              {dirty ? 'Edited · not applied to the graph' : 'Matches the generated graph'}
            </div>
          </div>
        </div>
        <div className="source-hint">
          <Code2 size={13} />
          <span>
            {importable
              ? 'Edit or paste code, then apply it to rebuild the graphs.'
              : 'This target is emit-only: Schematic can generate it but cannot import it back.'}
          </span>
        </div>
        <div className="source-actions">
          <button className="button ghost" onClick={revertSource} disabled={!dirty}>
            <RotateCcw size={13} /> Revert
          </button>
          <button className="button primary" onClick={() => applySource()} disabled={!dirty || !importable}>
            <Wand2 size={13} /> Apply to Graph
          </button>
        </div>
      </div>

      <div className="source-editor-wrap">
        <div className="source-editor-top">
          <span className="language-chip">
            <i style={{ background: language.color }} />
            {language.label}
          </span>
          <span className="source-file-path">{language.filename}</span>
          <span className={classNames('source-state', dirty ? 'dirty' : 'clean')}>{dirty ? 'UNSAVED CHANGES' : 'IN SYNC'}</span>
        </div>
        <div className="source-editor">
          <CodeEditor
            value={sourceDraft}
            language={project.targetLanguage}
            onChange={setSourceDraft}
            ariaLabel={`${language.label} source editor`}
          />
        </div>
      </div>

      <div className={classNames('source-problems', errors.length > 0 && 'has-errors')}>
        <div className="source-problems-head">
          <span>Source Problems</span>
          <span className="source-problem-count">{errors.length ? `${errors.length} error${errors.length === 1 ? '' : 's'}` : 'No errors'}</span>
        </div>
        <div className="source-problems-list">
          {sourceIssues.length === 0 && (
            <div className="problems-clear">
              <CheckCircle2 size={14} />
              {dirty ? 'Source is ready to apply.' : 'The editor matches the generated graph.'}
            </div>
          )}
          {sourceIssues.map((issue, i) => (
            <div className="problem-row error" key={`${issue.line}-${issue.column}-${i}`}>
              <AlertCircle size={12} />
              <span className="issue-location">{issue.line}:{issue.column}</span>
              <span>{issue.message}</span>
            </div>
          ))}
        </div>
        {compiled.diagnostics.length > 0 && errors.length === 0 && (
          <div className="source-graph-warning">
            The current graph still reports {compiled.diagnostics.length} problem{compiled.diagnostics.length === 1 ? '' : 's'}.
          </div>
        )}
      </div>
    </main>
  );
}
