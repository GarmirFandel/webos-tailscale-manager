#!/usr/bin/env node
// Prints the notes of a version (default: the current one) from
// service/CHANGELOG.md, for the GitHub release: node tools/release-notes.js 1.3.0
'use strict';

const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const version = process.argv[2] || JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
const repo = process.env.GITHUB_REPOSITORY || 'GarmirFandel/webos-tailscale-manager';
const sections = fs.readFileSync(path.join(root, 'service', 'CHANGELOG.md'), 'utf8').split(/^## /m).slice(1);
const at = sections.findIndex((s) => s.split(/\s/)[0] === version);
if (at < 0) {
  console.error(`service/CHANGELOG.md has no notes for ${version}`);
  process.exit(1);
}
const previous = sections[at + 1] && sections[at + 1].split(/\s/)[0];
console.log(sections[at].slice(sections[at].indexOf('\n') + 1).trim());
if (previous) console.log(`\n**Full Changelog**: https://github.com/${repo}/compare/v${previous}...v${version}`);
