/**
 * Secret masking for every audit output file.
 *
 * An audit reads a repository that may hold private keys and live tokens. A
 * secret is reported by file, line, type and fingerprint or first and last 4
 * characters, never verbatim. Every audit output goes through writeMasked,
 * which scans the content just before it is written, whatever produced it.
 */

import { mkdirSync, writeFileSync } from 'fs';
import { dirname } from 'path';

interface SecretPattern {
  type: string;
  re: RegExp;
  /** Capture group holding the secret itself (default: the whole match). */
  group?: number;
}

/**
 * Known token formats. Each regex is global; group, when set, is the part to
 * mask so a label such as "Bearer " or "aws_secret_access_key=" stays readable.
 */
const TOKEN_PATTERNS: SecretPattern[] = [
  { type: 'AWS access key id', re: /\b(?:AKIA|ASIA|ABIA|ACCA)[0-9A-Z]{16}\b/g },
  { type: 'AWS secret access key', re: /(aws_?secret_?access_?key["']?\s*[:=]\s*["']?)([A-Za-z0-9/+=]{40})(?![A-Za-z0-9/+=])/gi, group: 2 },
  { type: 'GitHub token', re: /\bgh[pousr]_[A-Za-z0-9]{36,255}\b/g },
  { type: 'GitHub fine-grained token', re: /\bgithub_pat_[A-Za-z0-9_]{22,255}\b/g },
  { type: 'GitLab token', re: /\bglpat-[A-Za-z0-9_-]{20,}\b/g },
  { type: 'Slack token', re: /\bxox[abeoprs]-[A-Za-z0-9-]{10,}\b/g },
  { type: 'Slack webhook', re: /https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9/_-]{20,}/g },
  { type: 'Stripe key', re: /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}\b/g },
  { type: 'Stripe webhook secret', re: /\bwhsec_[A-Za-z0-9]{24,}\b/g },
  { type: 'Anthropic API key', re: /\bsk-ant-[A-Za-z0-9_-]{20,}/g },
  { type: 'OpenAI API key', re: /\bsk-(?!ant-)(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{32,}/g },
  { type: 'Google API key', re: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { type: 'npm token', re: /\bnpm_[A-Za-z0-9]{36}\b/g },
  { type: 'PyPI token', re: /\bpypi-[A-Za-z0-9_-]{50,}/g },
  { type: 'DigitalOcean token', re: /\bdo[pro]_v1_[a-f0-9]{64}\b/g },
  { type: 'SendGrid key', re: /\bSG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}/g },
  { type: 'Twilio key', re: /\bSK[0-9a-fA-F]{32}\b/g },
  { type: 'JWT', re: /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g },
  { type: 'bearer token', re: /(\bBearer\s+)([A-Za-z0-9._~+/-]{20,}=*)/g, group: 2 },
  { type: 'credentials in URL', re: /(\b[a-z][a-z0-9+.-]*:\/\/[^\s:@/"']+:)([^\s@/"']{6,})(@)/gi, group: 2 },
];

/** A PEM (or PGP armored) private key block, whatever its key type. */
const PRIVATE_KEY_BLOCK = /-----BEGIN ((?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?)-----[\s\S]*?-----END \1-----/g;
/** A private key header whose block was cut short (no END line). */
const PRIVATE_KEY_HEADER = /-----BEGIN ((?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?)-----(?:(?!-----END)[\s\S]){0,8192}/g;

export interface SecretFinding {
  type: string;
  /** 1-based line of the secret's first character. */
  line: number;
  /** Type and first/last 4 characters, never the secret. */
  masked: string;
}

/** "abcd…wxyz" for long values; shorter ones show no characters at all. */
export function preview(secret: string): string {
  return secret.length >= 16 ? `${secret.slice(0, 4)}…${secret.slice(-4)}` : '…';
}

function tokenLabel(type: string, secret: string): string {
  return `[masked ${type} ${preview(secret)}]`;
}

function lineAt(text: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
}

/** Locates every secret in text by type and line, with a masked preview. */
export function findSecrets(text: string): SecretFinding[] {
  const found: SecretFinding[] = [];
  const keyBlocks: Array<[number, number]> = [];
  for (const re of [PRIVATE_KEY_BLOCK, PRIVATE_KEY_HEADER]) {
    re.lastIndex = 0;
    for (let m = re.exec(text); m; m = re.exec(text)) {
      const start = m.index;
      if (keyBlocks.some(([a, b]) => start >= a && start < b)) continue;
      keyBlocks.push([start, start + m[0].length]);
      found.push({ type: m[1], line: lineAt(text, start), masked: `[masked ${m[1]} block]` });
    }
  }
  for (const p of TOKEN_PATTERNS) {
    p.re.lastIndex = 0;
    for (let m = p.re.exec(text); m; m = p.re.exec(text)) {
      if (m[0].length === 0) { p.re.lastIndex++; continue; }
      const secret = p.group ? m[p.group] : m[0];
      const offset = p.group ? m.index + m[0].indexOf(secret) : m.index;
      if (keyBlocks.some(([a, b]) => offset >= a && offset < b)) continue;
      found.push({ type: p.type, line: lineAt(text, offset), masked: tokenLabel(p.type, secret) });
    }
  }
  return found.sort((a, b) => a.line - b.line);
}

/** Text with every private key block and known token replaced by its type and first/last 4 characters. */
export function maskSecrets(text: string): string {
  let out = text.replace(PRIVATE_KEY_BLOCK, (_all, type: string) => `[masked ${type} block]`);
  out = out.replace(PRIVATE_KEY_HEADER, (_all, type: string) => `[masked ${type} block]`);
  for (const p of TOKEN_PATTERNS) {
    out = out.replace(p.re, (...args: unknown[]) => {
      const whole = args[0] as string;
      if (whole.startsWith('[masked ')) return whole;
      if (!p.group) return tokenLabel(p.type, whole);
      const groups = args.slice(1, -2) as Array<string | undefined>;
      return groups.map((g, i) => (i + 1 === p.group ? tokenLabel(p.type, g ?? '') : g ?? '')).join('');
    });
  }
  return out;
}

/**
 * Writes an audit output file with every secret masked. Objects are written
 * as pretty JSON. This is the only way an audit output reaches disk.
 */
export function writeMasked(path: string, content: string | object): void {
  const text = typeof content === 'string' ? content : `${JSON.stringify(content, null, 2)}\n`;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, maskSecrets(text), 'utf-8');
}
