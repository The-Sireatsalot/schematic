import { useEffect, useRef } from 'react';
import { basicSetup } from 'codemirror';
import { Compartment, EditorState, type Extension } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import { indentWithTab } from '@codemirror/commands';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { tags as t } from '@lezer/highlight';
import type { LanguageId } from '../types';
import { languageExtension } from './language';

const editorTheme = EditorView.theme(
  {
    '&': {
      color: '#d9dde4',
      backgroundColor: 'transparent',
      height: '100%',
      fontSize: '12.5px',
    },
    '.cm-scroller': {
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace',
      lineHeight: '1.55',
      overflow: 'auto',
    },
    '.cm-content': {
      padding: '12px 0 24px',
      caretColor: '#f3b04a',
    },
    '.cm-line': { padding: '0 16px' },
    '.cm-gutters': {
      backgroundColor: '#0d0f12',
      color: '#515966',
      borderRight: '1px solid #22262c',
      minWidth: '38px',
    },
    '.cm-lineNumbers .cm-gutterElement': { padding: '0 8px 0 10px' },
    '.cm-activeLineGutter': { backgroundColor: '#161a20', color: '#aeb5bf' },
    '.cm-activeLine': { backgroundColor: 'rgba(255,255,255,0.028)' },
    '&.cm-focused': { outline: 'none' },
    '.cm-selectionBackground, ::selection': { backgroundColor: '#2b4f76 !important' },
    '.cm-cursor': { borderLeftColor: '#f3b04a', borderLeftWidth: '2px' },
    '.cm-foldGutter': { color: '#5a6270' },
    '.cm-panels': { backgroundColor: '#14171c', color: '#d9dde4' },
    '.cm-tooltip': {
      backgroundColor: '#171b21',
      border: '1px solid #343b45',
      color: '#e7e9ec',
      borderRadius: '4px',
    },
    '.cm-tooltip-autocomplete > ul > li[aria-selected]': { backgroundColor: '#2c4058', color: '#fff' },
    '.cm-searchMatch': { backgroundColor: '#5b4a1e', outline: '1px solid #a67c2e' },
  },
  { dark: true }
);

const highlight = HighlightStyle.define([
  { tag: t.keyword, color: '#c792ea' },
  { tag: [t.name, t.deleted, t.character, t.propertyName], color: '#d9dde4' },
  { tag: [t.function(t.variableName), t.labelName], color: '#82aaff' },
  { tag: [t.color, t.constant(t.name), t.standard(t.name)], color: '#f78c6c' },
  { tag: [t.definition(t.name), t.separator], color: '#e7e9ec' },
  { tag: [t.typeName, t.className, t.number, t.changed, t.annotation, t.modifier, t.self, t.namespace], color: '#ffcb6b' },
  { tag: [t.operator, t.operatorKeyword], color: '#89ddff' },
  { tag: [t.string, t.special(t.brace)], color: '#c3e88d' },
  { tag: [t.meta, t.comment], color: '#66707f', fontStyle: 'italic' },
  { tag: t.strong, fontWeight: '600' },
  { tag: t.emphasis, fontStyle: 'italic' },
  { tag: t.invalid, color: '#ff6b6b' },
]);

interface Props {
  value: string;
  language: LanguageId;
  readOnly?: boolean;
  onChange?: (value: string) => void;
  className?: string;
  ariaLabel?: string;
}

export function CodeEditor({ value, language, readOnly = false, onChange, className, ariaLabel }: Props) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const languageCompartment = useRef(new Compartment());
  const readOnlyCompartment = useRef(new Compartment());
  const onChangeRef = useRef(onChange);
  const syncingRef = useRef(false);
  onChangeRef.current = onChange;

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const extensions: Extension[] = [
      basicSetup,
      editorTheme,
      syntaxHighlighting(highlight),
      EditorView.lineWrapping,
      keymap.of([indentWithTab]),
      languageCompartment.current.of(languageExtension(language)),
      readOnlyCompartment.current.of([
        EditorState.readOnly.of(readOnly),
        EditorView.editable.of(!readOnly),
      ]),
      EditorView.updateListener.of((update) => {
        if (!update.docChanged || syncingRef.current || readOnly) return;
        onChangeRef.current?.(update.state.doc.toString());
      }),
      EditorView.contentAttributes.of({ 'aria-label': ariaLabel ?? 'Code editor' }),
    ];
    const view = new EditorView({
      state: EditorState.create({ doc: value, extensions }),
      parent: host,
    });
    viewRef.current = view;
    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // The editor is created once; props are synced below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({ effects: languageCompartment.current.reconfigure(languageExtension(language)) });
  }, [language]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: readOnlyCompartment.current.reconfigure([
        EditorState.readOnly.of(readOnly),
        EditorView.editable.of(!readOnly),
      ]),
    });
  }, [readOnly]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (current === value) return;
    syncingRef.current = true;
    try {
      view.dispatch({
        changes: { from: 0, to: current.length, insert: value },
        selection: { anchor: Math.min(view.state.selection.main.head, value.length) },
      });
    } finally {
      syncingRef.current = false;
    }
  }, [value]);

  return <div ref={hostRef} className={`code-editor ${className ?? ''}`} />;
}
