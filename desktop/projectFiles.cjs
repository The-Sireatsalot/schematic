'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');

const PROJECT_FILTERS = [
  { name: 'Schematic project', extensions: ['json'] },
  { name: 'All files', extensions: ['*'] },
];

/**
 * Resolve and validate a project path before touching the filesystem. The
 * renderer is untrusted: it may only pass a plain absolute path.
 */
function resolveProjectPath(filePath) {
  if (typeof filePath !== 'string' || !filePath.trim()) {
    throw new Error('No project path was given.');
  }
  if (filePath.includes('\0') || !path.isAbsolute(filePath)) {
    throw new Error('Project paths must be absolute.');
  }
  return path.resolve(filePath);
}

async function readProjectFile(filePath) {
  return fs.readFile(resolveProjectPath(filePath), 'utf8');
}

async function writeProjectFile(filePath, text) {
  if (typeof text !== 'string') throw new Error('No project data was given.');
  const resolved = resolveProjectPath(filePath);
  await fs.writeFile(resolved, text, 'utf8');
  return resolved;
}

module.exports = { PROJECT_FILTERS, resolveProjectPath, readProjectFile, writeProjectFile };
