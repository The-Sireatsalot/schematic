import { AlertCircle, CheckCircle2, Code2, Copy, ExternalLink, TriangleAlert } from 'lucide-react';
import type { CompileOutput } from '../types';
import { languageInfo } from '../languages';
import { useActiveGraph, useActiveProject, useAppStore } from '../store';
import { CodeEditor } from '../editor/CodeEditor';
import { classNames } from '../util';

interface Props {
  compiled: CompileOutput;
}

export function CodePanel({ compiled }: Props) {
  const project = useActiveProject();
  const active = useActiveGraph();
  const enterSourceMode = useAppStore((s) => s.enterSourceMode);
  const focusNode = useAppStore((s) => s.focusNode);
  const setActiveGraph = useAppStore((s) => s.setActiveGraph);
  const toast = useAppStore((s) => s.toast);
  const language = languageInfo(project.targetLanguage);
  const errors = compiled.diagnostics.filter((d) => d.severity === 'error');
  const warnings = compiled.diagnostics.filter((d) => d.severity === 'warning');

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(compiled.code);
      toast('Source copied to clipboard.', 'success');
    } catch {
      toast('Could not copy to clipboard.', 'error');
    }
  };

  return (
    <aside className="right-panel">
      <div className="code-panel-head">
        <div className="code-panel-title">
          <Code2 size={14} />
          <span>Generated Source</span>
          <span className="language-chip">
            <i style={{ background: language.color }} />
            {language.label}
          </span>
        </div>
        <div className="code-panel-actions">
          <button className="icon-button small" title="Copy source" onClick={copy}>
            <Copy size={13} />
          </button>
          <button className="button ghost compact" onClick={enterSourceMode} title="Open the editable source view">
            <ExternalLink size={12} /> Edit
          </button>
        </div>
      </div>
      <div className="code-panel-file">
        <span>{language.filename}</span>
        <span className="readonly-tag">READ ONLY</span>
      </div>
      <div className="code-preview">
        <CodeEditor value={compiled.code} language={project.targetLanguage} readOnly ariaLabel={`Generated ${language.label} source`} />
      </div>
      <div className="problems-panel">
        <div className="problems-head">
          <span>Problems</span>
          <div className="problem-counts">
            <span className={classNames('problem-count', errors.length > 0 && 'has-errors')}>
              <AlertCircle size={11} /> {errors.length}
            </span>
            <span className={classNames('problem-count', warnings.length > 0 && 'has-warnings')}>
              <TriangleAlert size={11} /> {warnings.length}
            </span>
          </div>
        </div>
        <div className="problems-list">
          {compiled.diagnostics.length === 0 && (
            <div className="problems-clear">
              <CheckCircle2 size={14} /> No problems in this project.
            </div>
          )}
          {compiled.diagnostics.map((d) => (
            <button
              key={d.id}
              className={classNames('problem-row', d.severity)}
              onClick={() => {
                if (d.nodeId) focusNode(d.nodeId);
                else if (d.graphId) setActiveGraph(d.graphId);
              }}
              title={d.nodeId ? 'Select the node that reported this' : undefined}
            >
              {d.severity === 'error' ? <AlertCircle size={12} /> : <TriangleAlert size={12} />}
              <span>{d.message}</span>
            </button>
          ))}
          {compiled.diagnostics.length > 0 && (
            <div className="problems-context">
              {active.kind === 'main' ? 'Main graph' : active.name} · {language.filename}
            </div>
          )}
        </div>
      </div>
    </aside>
  );
}
