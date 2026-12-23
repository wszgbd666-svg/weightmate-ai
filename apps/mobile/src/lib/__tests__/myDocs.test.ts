/**
 * Private-document helpers: size guard, mime guess, digest builder.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildPrivateDocsDigest,
  DIGEST_CHARS_PER_DOC,
  DIGEST_MAX_DOCS,
  DIGEST_TOTAL_CHARS,
  fmtBytes,
  guessMimeType,
  PRIVATE_DOC_MAX_BYTES,
  validatePickedDoc,
} from '../myDocs';

describe('fmtBytes', () => {
  it('uses B / KB / MB with sensible rounding', () => {
    assert.equal(fmtBytes(0), '0 B');
    assert.equal(fmtBytes(512), '512 B');
    assert.equal(fmtBytes(2048), '2.0 KB');
    assert.equal(fmtBytes(250 * 1024), '250 KB');
    assert.equal(fmtBytes(10 * 1024 * 1024), '10.0 MB');
    assert.equal(fmtBytes(-5), '0 B');
  });
});

describe('guessMimeType', () => {
  it('keeps a real mime type from the picker', () => {
    assert.equal(guessMimeType('report.bin', 'application/pdf'), 'application/pdf');
  });
  it('falls back to the extension when picker gives octet-stream or nothing', () => {
    assert.equal(guessMimeType('体检报告.PDF', null), 'application/pdf');
    assert.equal(guessMimeType('plan.docx', 'application/octet-stream'), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    assert.equal(guessMimeType('rehab.txt', undefined), 'text/plain');
    assert.equal(guessMimeType('scan.png', ''), 'image/png');
    assert.equal(guessMimeType('unknown.xyz', null), 'application/octet-stream');
  });
});

describe('validatePickedDoc', () => {
  it('accepts a normal file and fills mime/size', () => {
    const out = validatePickedDoc({ name: 'report.pdf', size: 1_500_000, mimeType: 'application/pdf' });
    assert.equal(out.ok, true);
    if (out.ok) {
      assert.equal(out.name, 'report.pdf');
      assert.equal(out.mimeType, 'application/pdf');
      assert.equal(out.size, 1_500_000);
    }
  });
  it('rejects files over 10MB before upload', () => {
    const out = validatePickedDoc({ name: 'big.pdf', size: PRIVATE_DOC_MAX_BYTES + 1 });
    assert.equal(out.ok, false);
    if (!out.ok) assert.match(out.error, /不能超过 10\.0 MB/);
  });
  it('allows exactly 10MB and fills missing size with 0', () => {
    assert.equal(validatePickedDoc({ name: 'edge.pdf', size: PRIVATE_DOC_MAX_BYTES }).ok, true);
    const noSize = validatePickedDoc({ name: 'a.jpg', size: null });
    assert.equal(noSize.ok, true);
    if (noSize.ok) assert.equal(noSize.size, 0);
  });
  it('defaults empty names', () => {
    const out = validatePickedDoc({ name: '   ' });
    assert.equal(out.ok, true);
    if (out.ok) assert.equal(out.name, '未命名文件');
  });
});

describe('buildPrivateDocsDigest', () => {
  it('returns null when there is no text', () => {
    assert.equal(buildPrivateDocsDigest([]), null);
    assert.equal(buildPrivateDocsDigest([{ title: '空白', text: '   \n  ' }]), null);
  });
  it('collapses whitespace and keeps title / kind', () => {
    const out = buildPrivateDocsDigest([
      { title: '术后康复计划', kind_label: '术后康复', text: '  第 1 周\n\n 踝泵  每天 3 组 ' },
    ]);
    assert.ok(out);
    assert.equal(out.docs.length, 1);
    assert.equal(out.docs[0]?.title, '术后康复计划');
    assert.equal(out.docs[0]?.kind, '术后康复');
    assert.equal(out.docs[0]?.excerpt, '第 1 周 踝泵 每天 3 组');
    assert.match(out.note, /privateDocs/);
  });
  it('caps doc count, per-doc length and total budget', () => {
    const long = '数'.repeat(DIGEST_CHARS_PER_DOC + 500);
    const input = Array.from({ length: 8 }, (_, i) => ({
      title: `报告${i + 1}`,
      kind_label: '体检 / 医疗报告',
      text: long,
    }));
    const out = buildPrivateDocsDigest(input);
    assert.ok(out);
    assert.equal(out.docs.length, DIGEST_MAX_DOCS);
    assert.equal(out.docs[0]?.excerpt.length, DIGEST_CHARS_PER_DOC + 1); // + ellipsis
    const total = out.docs.reduce((n, d) => n + d.excerpt.length, 0);
    assert.ok(total <= DIGEST_TOTAL_CHARS + DIGEST_MAX_DOCS, `total ${total}`);
    assert.match(out.docs[0]?.title ?? '', /报告1/);
  });
  it('skips empty docs and still fills up to the cap', () => {
    const out = buildPrivateDocsDigest([
      { title: '空', text: '' },
      { title: '有效', text: '内容' },
    ]);
    assert.ok(out);
    assert.equal(out.docs.length, 1);
    assert.equal(out.docs[0]?.title, '有效');
  });
});
