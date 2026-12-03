import {
  Emitter,
  ATOM_PREC,
  PRECEDENCE,
  analyze,
  declaresList,
  indentLines,
  pad,
  wrapCode,
  type IfParts,
} from '../../compiler/emitterBase';
import {
  BOOL_TEXT_FN,
  type CompiledFunc,
  type Expr,
  type Program,
  type Stmt,
  defaultValue,
  stmtReads,
  typeOf,
} from '../../compiler/ir';
import type { BinaryOp, DataType, LanguageId, MathFn } from '../../types';
import { escapeString, formatFloat } from '../../util';
import { JsEmitter } from '../javascript/emitter';
export class TsEmitter extends JsEmitter {
  id: LanguageId = 'typescript';
  filename = 'main.ts';
  ts = true;
}

/* ------------------------------------------------------------------ */
/*  C#                                                                 */
/* ------------------------------------------------------------------ */

