/*
 * json-format.js — Format JSON cho tab Format: nhận cả JSON thường, JSON đã bị escape thành chuỗi
 * (\" hoặc \u0022, nhiều lớp), chữ mã \uXXXX, chuỗi JSON lồng bên trong giá trị, và JSON bị cắt cụt.
 * Global `JsonFormat` trong trình duyệt, hoặc require trong Node.
 */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./json-parser'), require('./from-string'));
  else root.JsonFormat = factory(root.JsonParser, root.JsonFromString);
}(typeof self !== 'undefined' ? self : this, function (Parser, FromString) {
  'use strict';

  /**
   * @param {string} text
   * @param {{indent?: number|string, minify?: boolean, sortKeys?: boolean, expandStrings?: boolean,
   *   ascii?: boolean, decodeEscapes?: boolean, repairTruncated?: boolean}} [options]
   * @returns {{ok: true, json: string, layers: number, bom: boolean, truncated: boolean, cutEscapes: number,
   *   decoded: number, expanded: number, repaired: string[]} | {ok: false, error: Error, layers: number}}
   */
  function formatText(text, options) {
    const opts = Object.assign({}, options);
    const src = String(text);
    const bom = src.charCodeAt(0) === 0xfeff;
    const body = bom ? src.slice(1) : src;
    const stats = {};
    opts.stats = stats;

    let r = FromString.fromString(body, opts);
    let truncated = false;
    let cutEscapes = 0;
    // Chuỗi bị cắt giữa một mã \uXXXX rồi mới đóng nháy (vd "...Thi\u1E"): bỏ mã dở đó.
    let fixedBody = body;
    while (!r.ok && opts.repairTruncated && r.layers === 0 && cutEscapes < 100 &&
      /unicode escape/.test(r.error.reason) && /^\\u[0-9a-fA-F]{0,3}"/.test(fixedBody.slice(r.error.index))) {
      const at = r.error.index;
      fixedBody = fixedBody.slice(0, at) + fixedBody.slice(at).replace(/^\\u[0-9a-fA-F]{0,3}/, '');
      cutEscapes++;
      r = FromString.fromString(fixedBody, opts);
    }
    if (!r.ok && opts.repairTruncated && r.layers === 0 && /end of input|Unterminated string/.test(r.error.reason)) {
      // Cả khối JSON bị cắt cụt: tự đóng ngoặc để xem được, vẫn báo rõ.
      const fixed = Parser.closeTruncated(fixedBody.trim());
      if (fixed !== null) {
        r = { ok: true, json: Parser.format(fixed, opts), layers: 0 };
        truncated = true;
      }
    }
    if (!r.ok) return r;
    return {
      ok: true, json: r.json, layers: r.layers, bom: bom, truncated: truncated, cutEscapes: cutEscapes,
      decoded: stats.decoded || 0, expanded: stats.expanded || 0, repaired: stats.repaired || []
    };
  }

  /**
   * Thông báo cho người dùng từ kết quả formatText thành công: info (đã làm gì) và warn (cần chú ý).
   * @returns {{info: string[], warn: string[]}}
   */
  function notes(r) {
    const info = [];
    const warn = [];
    if (r.bom) info.push('Đã bỏ ký tự BOM ở đầu.');
    if (r.layers) info.push('Đã gỡ ' + r.layers + ' lớp chuỗi.');
    if (r.expanded) info.push('Đã mở ' + r.expanded + ' JSON lồng trong chuỗi.');
    if (r.decoded) info.push('Đã giải mã ' + r.decoded + ' mã \\u còn sót.');
    if (r.cutEscapes) warn.push('Có ' + r.cutEscapes + ' mã \\u bị cắt dở ngay trước dấu đóng chuỗi, đã bỏ đi.');
    if (r.truncated) warn.push('JSON bị cắt cụt ở cuối: đã tự đóng ngoặc để xem, phần bị mất không khôi phục được.');
    if (r.repaired && r.repaired.length) {
      warn.push('Chuỗi JSON ở ' + r.repaired.join(', ') + ' bị cắt cụt: đã tự đóng ngoặc để xem, phần cuối bị mất không khôi phục được.');
    }
    return { info: info, warn: warn };
  }

  return { formatText: formatText, notes: notes };
}));
