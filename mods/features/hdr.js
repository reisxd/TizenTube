import { configRead } from '../config.js';

/**
 * "Allow HDR" setting.
 *
 * On many Tizen TVs, HDR videos play much darker than in the stock YouTube app
 * (see #210 and #220), and YouTube TV gives no way to pick a non-HDR version:
 * every entry in the quality menu is HDR. When the setting is off, two things happen:
 *
 * 1. The player is told the TV can't decode HDR (MediaSource.isTypeSupported
 *    returns false for HDR codec strings and HDR transfer functions), so it
 *    doesn't ask for HDR streams.
 * 2. HDR formats are removed from the player response, as long as at least one
 *    SDR video format is left, so the quality menu lists the normal versions.
 *
 * HDR is recognised by:
 *  - VP9 profile 2 (vp09.02... / vp9.2)
 *  - an "eotf" or codec-string transfer function of PQ (smpte2084 / 16) or HLG (arib-std-b67 / 18)
 *  - BT.2020 colour primaries in colorInfo
 *  - "HDR" in the quality label
 */

const HDR_TYPE = /vp0?9\.0?2|smpte2084|arib-std-b67|bt2020|\.09\.1[68]\./i;

function hdrAllowed() {
  return configRead('enableHdr') !== false;
}

export function isHdrFormat(format) {
  if (!format || typeof format !== 'object') return false;
  if (HDR_TYPE.test(format.mimeType || '')) return true;
  if (/HDR/i.test(format.qualityLabel || '')) return true;
  const color = format.colorInfo;
  if (color) {
    const info = `${color.primaries || ''} ${color.transferCharacteristics || ''}`;
    if (/BT2020|SMPTEST2084|ARIB_STD_B67/i.test(info)) return true;
  }
  return false;
}

function hookIsTypeSupported(MS) {
  if (!MS || typeof MS.isTypeSupported !== 'function' || MS.isTypeSupported._ttHdr) return;
  const orig = MS.isTypeSupported.bind(MS);
  const hooked = function (type) {
    if (!hdrAllowed() && HDR_TYPE.test(String(type))) return false;
    return orig(type);
  };
  hooked._ttHdr = true;
  MS.isTypeSupported = hooked;
}

hookIsTypeSupported(window.MediaSource);
hookIsTypeSupported(window.WebKitMediaSource);

const origParse = JSON.parse;
JSON.parse = function () {
  const r = origParse.apply(this, arguments);
  try {
    const formats = r?.streamingData?.adaptiveFormats;
    if (Array.isArray(formats) && !hdrAllowed()) {
      const isVideo = (f) => f && typeof f.mimeType === 'string' && f.mimeType.startsWith('video/');
      const hasSdrVideo = formats.some((f) => isVideo(f) && !isHdrFormat(f));
      if (hasSdrVideo) {
        r.streamingData.adaptiveFormats = formats.filter((f) => !isVideo(f) || !isHdrFormat(f));
      }
    }
  } catch (err) {
    console.warn('[TizenTube] HDR filter failed:', err);
  }
  return r;
};
