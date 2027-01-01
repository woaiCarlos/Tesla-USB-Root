// Surge / Loon response rewrite for Tesla app_config / vehicle_data feature flags
// Field numbers verified directly against TeslaV4Unreal 4.64.1 main.jsbundle (Hermes v96) bytecode:
//   - /api/1/users/app_config:
//       fsdStatistics = true, fsdAgreementEnabled = true
//   - /api/1/vehicles/*/vehicle_data:
//       JSON vehicle_config: sentry_preview_supported = true, webcam_supported = true
//       Protobuf vehicle_data:
//         TOP 7 (VehicleConfig):
//           field 139 (0x8b, webcamSupported):            0 -> 1 (in-place)
//           field 172 (0xac, sentryPreviewSupported):     0 -> 1 (in-place)
//           field 176 (0xb0, mobileDashcamViewerVersion): absent -> insert 1 (length prefix updated)
//           field 183 (0xb7, isChinaVehicle):             1 -> 0 (in-place)
//         TOP 18 (VehicleDetail):
//           field 16  (0x10, webcamAvailable):            0 -> 1 (in-place)
//           field 24  (0x18, featureBitmaskList):         bit 80 (byte[10] |= 0x01) MOBILE_APP_FEATURE_UPLOAD_CAR_WRAP
//           field 54  (0x36, mobileDashcamViewerEnabled): 0 -> 1 (in-place)
//           field 63  (0x3f, fsdStatsSupported):          already 1 on vehicle
//           field 70  (0x46, fsdAppSupported):            0 -> 1 (in-place)
// Pure JS (no Node Buffer dependency), compatible with Surge / Loon / QX.

const B64_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function b64ToBytes(b64) {
  const clean = b64.replace(/[\r\n\s=]/g, "");
  const len = clean.length;
  const out = new Uint8Array(Math.floor((len * 3) / 4));
  let p = 0;
  for (let i = 0; i < len; i += 4) {
    const a = B64_CHARS.indexOf(clean[i]);
    const b = B64_CHARS.indexOf(clean[i + 1]);
    const c = i + 2 < len ? B64_CHARS.indexOf(clean[i + 2]) : -1;
    const d = i + 3 < len ? B64_CHARS.indexOf(clean[i + 3]) : -1;
    out[p++] = (a << 2) | (b >> 4);
    if (c >= 0) out[p++] = ((b & 15) << 4) | (c >> 2);
    if (d >= 0) out[p++] = ((c & 3) << 6) | d;
  }
  return out.subarray(0, p);
}

function bytesToB64(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    out += B64_CHARS[a >> 2];
    out += B64_CHARS[((a & 3) << 4) | (b >> 4)];
    out += i + 1 < bytes.length ? B64_CHARS[((b & 15) << 2) | (c >> 6)] : "=";
    out += i + 2 < bytes.length ? B64_CHARS[c & 63] : "=";
  }
  return out;
}

function readVarint(buf, pos) {
  let val = 0;
  let shift = 0;
  while (pos < buf.length) {
    const b = buf[pos++];
    val += (b & 0x7f) * Math.pow(2, shift);
    if ((b & 0x80) === 0) return [val, pos];
    shift += 7;
    if (shift > 53) return [null, -1];
  }
  return [null, -1];
}

function encodeVarint(val) {
  const out = [];
  let v = val;
  while (v >= 0x80) {
    out.push((v & 0x7f) | 0x80);
    v = Math.floor(v / 128);
  }
  out.push(v);
  return out;
}

function concatChunks(chunks) {
  let total = 0;
  for (const ch of chunks) total += ch.length;
  const out = new Uint8Array(total);
  let off = 0;
  for (const ch of chunks) {
    out.set(ch, off);
    off += ch.length;
  }
  return out;
}

// Patch a submessage's single-byte varint fields; append TOP 7 field 176 if absent.
function patchSubmessage(subBytes, targets, label, changed) {
  const copy = new Uint8Array(subBytes);
  const seen = {};
  let pos = 0;
  while (pos < copy.length) {
    const [key, nextPos] = readVarint(copy, pos);
    if (nextPos < 0) return copy;
    pos = nextPos;
    const f = Math.floor(key / 8);
    const wt = key & 7;
    if (wt === 0) {
      const valStart = pos;
      const [sv, vp] = readVarint(copy, pos);
      if (vp < 0 || vp > copy.length) return copy;
      if (Object.prototype.hasOwnProperty.call(targets, f)) {
        seen[f] = true;
        if (vp - valStart === 1 && sv !== targets[f]) {
          copy[valStart] = targets[f];
          changed.push(`${label}.${f}:${sv}->${targets[f]}`);
        }
      }
      pos = vp;
    } else if (wt === 1) {
      pos += 8;
    } else if (wt === 5) {
      pos += 4;
    } else if (wt === 2) {
      const [ln, lp] = readVarint(copy, pos);
      if (lp < 0 || lp + ln > copy.length) return copy;
      // Patch TOP 18 field 24 (featureBitmaskList): set bit 80 (byte[10] |= 0x01) for MOBILE_APP_FEATURE_UPLOAD_CAR_WRAP
      if (label === "proto.18" && f === 24 && ln > 10) {
        if ((copy[lp + 10] & 0x01) === 0) {
          const oldByte = copy[lp + 10];
          copy[lp + 10] = oldByte | 0x01;
          changed.push(`proto.18.24[10]:0x${oldByte.toString(16)}->0x${copy[lp + 10].toString(16)}(bit80)`);
        }
      }
      pos = lp + ln;
    } else {
      return copy;
    }
  }

  const extra = [];
  for (const [fk, fv] of Object.entries(targets)) {
    const fnum = Number(fk);
    if (!seen[fnum] && fnum === 176 && label === "proto.7") {
      extra.push(...encodeVarint(fnum * 8), ...encodeVarint(fv));
      changed.push(`${label}.${fnum}:+=${fv}`);
    }
  }
  if (extra.length > 0) {
    return concatChunks([copy, new Uint8Array(extra)]);
  }
  return copy;
}

function patchVehicleDataProto(b64Str, topPatches) {
  const bytes = b64ToBytes(b64Str);
  const chunks = [];
  const changed = [];
  let pos = 0;

  while (pos < bytes.length) {
    const fieldStart = pos;
    const [key, nextPos] = readVarint(bytes, pos);
    if (nextPos < 0) return { changed: [], b64: b64Str };
    pos = nextPos;
    const f = Math.floor(key / 8);
    const wt = key & 7;

    if (wt === 0) {
      const [, vp] = readVarint(bytes, pos);
      if (vp < 0) return { changed: [], b64: b64Str };
      chunks.push(bytes.subarray(fieldStart, vp));
      pos = vp;
    } else if (wt === 1) {
      chunks.push(bytes.subarray(fieldStart, pos + 8));
      pos += 8;
    } else if (wt === 5) {
      chunks.push(bytes.subarray(fieldStart, pos + 4));
      pos += 4;
    } else if (wt === 2) {
      const keyEnd = pos;
      const [ln, lp] = readVarint(bytes, pos);
      if (lp < 0 || lp + ln > bytes.length) return { changed: [], b64: b64Str };
      const bodyEnd = lp + ln;
      if (Object.prototype.hasOwnProperty.call(topPatches, f)) {
        const sub = bytes.subarray(lp, bodyEnd);
        const patchedSub = patchSubmessage(sub, topPatches[f], `proto.${f}`, changed);
        chunks.push(bytes.subarray(fieldStart, keyEnd));
        chunks.push(new Uint8Array(encodeVarint(patchedSub.length)));
        chunks.push(patchedSub);
      } else {
        chunks.push(bytes.subarray(fieldStart, bodyEnd));
      }
      pos = bodyEnd;
    } else {
      return { changed: [], b64: b64Str };
    }
  }

  return {
    changed,
    b64: changed.length > 0 ? bytesToB64(concatChunks(chunks)) : b64Str,
  };
}

const url = $request.url || "";
const body = $response.body;

if (!body) {
  $done({});
} else {
  try {
    const obj = JSON.parse(body);
    const changed = [];

    if (/\/api\/1\/users\/app_config/i.test(url) && obj && obj.response) {
      const targetFlags = {
        fsdStatistics: true,
        fsdAgreementEnabled: true,
        enableFsdReferral: true,
        enableReferralLoyaltyEntry: true,
      };
      const patchList = (arr, label) => {
        if (!Array.isArray(arr)) return;
        for (const item of arr) {
          if (item && Object.prototype.hasOwnProperty.call(targetFlags, item.name)) {
            const nextVal = targetFlags[item.name];
            if (item.enabled !== nextVal) {
              item.enabled = nextVal;
              changed.push(`${label}.${item.name}=${nextVal}`);
            }
          }
        }
      };

      const resp = obj.response;
      patchList(resp.user_toggles, "user_toggles");
      if (resp.vehicle_toggles && typeof resp.vehicle_toggles === "object") {
        for (const vin of Object.keys(resp.vehicle_toggles)) {
          patchList(resp.vehicle_toggles[vin], `vehicle_toggles.${vin}`);
        }
      }
      for (const k of Object.keys(resp)) {
        if (Array.isArray(resp[k]) && k !== "user_toggles" && k !== "energy_toggles") {
          patchList(resp[k], k);
        }
      }
    } else if (/\/api\/1\/vehicles\/[^/]+\/vehicle_data/i.test(url) && obj && obj.response) {
      const resp = obj.response;

      // 1) Patch JSON vehicle_config (present on let_sleep=true requests)
      if (resp.vehicle_config && typeof resp.vehicle_config === "object") {
        const vcTargets = {
          sentry_preview_supported: true,
          webcam_supported: true,
        };
        for (const [k, v] of Object.entries(vcTargets)) {
          if (k in resp.vehicle_config && resp.vehicle_config[k] !== v) {
            resp.vehicle_config[k] = v;
            changed.push(`vehicle_config.${k}=${v}`);
          }
        }
      }

      // 2) Patch protobuf vehicle_data (verified against TeslaV4Unreal 4.64.1 bytecode)
      if (typeof resp.vehicle_data === "string" && resp.vehicle_data.length > 0) {
        const protoRes = patchVehicleDataProto(resp.vehicle_data, {
          7: {
            139: 1, // webcamSupported
            172: 1, // sentryPreviewSupported
            176: 1, // mobileDashcamViewerVersion (inserted if absent)
            183: 0, // isChinaVehicle (1 -> 0)
          },
          18: {
            16: 1, // webcamAvailable (0 -> 1)
            54: 1, // mobileDashcamViewerEnabled (0 -> 1)
            70: 1, // fsdAppSupported (0 -> 1)
          },
        });
        if (protoRes.changed.length > 0) {
          resp.vehicle_data = protoRes.b64;
          changed.push(...protoRes.changed);
        }
      }
    }

    if (changed.length > 0) {
      console.log(`[tesla_flags] patched: ${changed.join(", ")}`);
      $done({ body: JSON.stringify(obj) });
    } else {
      $done({});
    }
  } catch (err) {
    console.log(`[tesla_flags] parse error: ${err}`);
    $done({});
  }
}
