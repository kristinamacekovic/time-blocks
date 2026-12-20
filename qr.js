// Minimal zero-dependency QR Code SVG generator (ISO/IEC 18004, Byte mode, EC Level L, Versions 1..15)
// Runs 100% locally in the browser so pairing tokens never leave the device.
(function (root) {
  "use strict";

  // Total codewords, EC codewords per block, [group1 blocks, group1 data cw, group2 blocks, group2 data cw] for EC Level L
  // Source: ISO/IEC 18004 Table 9 (Versions 1..15, Level L)
  const VERSIONS_L = [
    null,
    [19,  7,  1, 19, 0,  0],  // v1  (21x21)  max 17 bytes
    [34,  10, 1, 34, 0,  0],  // v2  (25x25)  max 32
    [55,  15, 1, 55, 0,  0],  // v3  (29x29)  max 53
    [80,  20, 1, 80, 0,  0],  // v4  (33x33)  max 78
    [108, 26, 1, 108, 0, 0],  // v5  (37x37)  max 106
    [136, 18, 2, 68, 0,  0],  // v6  (41x41)  max 134
    [156, 20, 2, 78, 0,  0],  // v7  (45x45)  max 154
    [194, 24, 2, 97, 0,  0],  // v8  (49x49)  max 192
    [232, 30, 2, 116, 0, 0],  // v9  (53x53)  max 230
    [274, 18, 2, 68, 2, 69],  // v10 (57x57)  max 271
    [324, 20, 4, 81, 0,  0],  // v11 (61x61)  max 321
    [370, 24, 2, 92, 2, 93],  // v12 (65x65)  max 367
    [428, 26, 4, 107, 0, 0],  // v13 (69x69)  max 425
    [461, 30, 3, 115, 1, 116],// v14 (73x73)  max 458
    [523, 22, 5, 87, 1, 88],  // v15 (77x77)  max 520
  ];

  // Alignment pattern centers per version (ISO/IEC 18004 Annex E)
  const ALIGN_POS = [
    [], [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34],
    [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50],
    [6, 30, 54], [6, 32, 58], [6, 34, 62], [6, 26, 46, 66], [6, 26, 48, 70]
  ];

  // Precomputed 15-bit format strings for EC Level L (01) and masks 0..7, XORed with 0x5412
  const FORMAT_L = [
    0x77c4, 0x72f3, 0x7daa, 0x789d, 0x662f, 0x6318, 0x6c41, 0x6976
  ];

  // Precomputed 18-bit version info strings for versions 7..15
  const VERSION_INFO = {
    7:  0x07c94, 8:  0x085bc, 9:  0x09a99, 10: 0x0a4d3,
    11: 0x0bbf6, 12: 0x0c762, 13: 0x0d847, 14: 0x0e60d, 15: 0x0f928
  };

  // GF(256) with primitive polynomial 0x11d
  const EXP = new Uint8Array(512);
  const LOG = new Uint8Array(256);
  (function initGF() {
    let x = 1;
    for (let i = 0; i < 255; i++) {
      EXP[i] = x;
      LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
    for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
  })();

  function gfMul(a, b) {
    return (a === 0 || b === 0) ? 0 : EXP[LOG[a] + LOG[b]];
  }

  function rsGenerator(degree) {
    let poly = [1];
    for (let i = 0; i < degree; i++) {
      const next = new Array(poly.length + 1).fill(0);
      const factor = EXP[i];
      for (let j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], factor);
      }
      poly = next;
    }
    return poly;
  }

  function rsRemainder(data, ecCount) {
    const gen = rsGenerator(ecCount);
    const rem = new Uint8Array(ecCount);
    for (let i = 0; i < data.length; i++) {
      const factor = data[i] ^ rem[0];
      rem.copyWithin(0, 1);
      rem[ecCount - 1] = 0;
      if (factor !== 0) {
        for (let j = 0; j < ecCount; j++) {
          rem[j] ^= gfMul(gen[j + 1], factor);
        }
      }
    }
    return rem;
  }

  function encodeData(bytes) {
    let ver = 0;
    for (let v = 1; v < VERSIONS_L.length; v++) {
      const dataCapBits = VERSIONS_L[v][0] * 8;
      const countBits = v <= 9 ? 8 : 16;
      const needed = 4 + countBits + bytes.length * 8;
      if (needed <= dataCapBits) { ver = v; break; }
    }
    if (!ver) throw new Error("Data too long for QR (max 520 bytes)");

    const [totalDataCw, ecPerBlock, g1Blocks, g1Data, g2Blocks, g2Data] = VERSIONS_L[ver];
    const bits = [];
    const pushBits = (val, len) => {
      for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
    };

    // Byte mode indicator 0100
    pushBits(0b0100, 4);
    pushBits(bytes.length, ver <= 9 ? 8 : 16);
    for (let i = 0; i < bytes.length; i++) pushBits(bytes[i], 8);

    // Terminator up to 4 zero bits
    const maxBits = totalDataCw * 8;
    const term = Math.min(4, maxBits - bits.length);
    for (let i = 0; i < term; i++) bits.push(0);
    while (bits.length % 8 !== 0) bits.push(0);

    const dataCw = new Uint8Array(totalDataCw);
    let bi = 0;
    for (let i = 0; i < bits.length; i += 8) {
      let b = 0;
      for (let k = 0; k < 8; k++) b = (b << 1) | bits[i + k];
      dataCw[bi++] = b;
    }
    const padBytes = [0xec, 0x11];
    let pi = 0;
    while (bi < totalDataCw) {
      dataCw[bi++] = padBytes[pi & 1];
      pi++;
    }

    // Split into blocks and compute Reed-Solomon EC
    const blocks = [];
    const ecs = [];
    let offset = 0;
    for (let i = 0; i < g1Blocks; i++) {
      const blk = dataCw.subarray(offset, offset + g1Data);
      offset += g1Data;
      blocks.push(blk);
      ecs.push(rsRemainder(blk, ecPerBlock));
    }
    for (let i = 0; i < g2Blocks; i++) {
      const blk = dataCw.subarray(offset, offset + g2Data);
      offset += g2Data;
      blocks.push(blk);
      ecs.push(rsRemainder(blk, ecPerBlock));
    }

    // Interleave data then EC codewords
    const finalCw = [];
    const maxBlockLen = Math.max(g1Data, g2Data);
    for (let i = 0; i < maxBlockLen; i++) {
      for (let b = 0; b < blocks.length; b++) {
        if (i < blocks[b].length) finalCw.push(blocks[b][i]);
      }
    }
    for (let i = 0; i < ecPerBlock; i++) {
      for (let b = 0; b < ecs.length; b++) {
        finalCw.push(ecs[b][i]);
      }
    }

    return { ver, codewords: finalCw };
  }

  function buildMatrix(ver, codewords) {
    const size = ver * 4 + 17;
    const mat = Array.from({ length: size }, () => new Uint8Array(size));
    const isFunc = Array.from({ length: size }, () => new Uint8Array(size));

    const setMod = (r, c, dark) => {
      if (r < 0 || r >= size || c < 0 || c >= size) return;
      mat[r][c] = dark ? 1 : 0;
      isFunc[r][c] = 1;
    };

    // Finder patterns + separators
    const drawFinder = (r0, c0) => {
      for (let dr = -1; dr <= 7; dr++) {
        for (let dc = -1; dc <= 7; dc++) {
          const r = r0 + dr, c = c0 + dc;
          if (r < 0 || r >= size || c < 0 || c >= size) continue;
          const dist = Math.max(Math.abs(dr - 3), Math.abs(dc - 3));
          setMod(r, c, dist !== 2 && dist !== 4);
        }
      }
    };
    drawFinder(0, 0);
    drawFinder(0, size - 7);
    drawFinder(size - 7, 0);

    // Alignment patterns
    const centers = ALIGN_POS[ver];
    for (let i = 0; i < centers.length; i++) {
      for (let j = 0; j < centers.length; j++) {
        const r0 = centers[i], c0 = centers[j];
        if ((r0 === 6 && c0 === 6) ||
            (r0 === 6 && c0 === size - 7) ||
            (r0 === size - 7 && c0 === 6)) continue;
        for (let dr = -2; dr <= 2; dr++) {
          for (let dc = -2; dc <= 2; dc++) {
            const dist = Math.max(Math.abs(dr), Math.abs(dc));
            setMod(r0 + dr, c0 + dc, dist !== 1);
          }
        }
      }
    }

    // Timing patterns
    for (let i = 8; i < size - 8; i++) {
      if (!isFunc[6][i]) setMod(6, i, (i & 1) === 0);
      if (!isFunc[i][6]) setMod(i, 6, (i & 1) === 0);
    }

    // Dark module + reserve format areas
    setMod(size - 8, 8, true);
    for (let i = 0; i <= 8; i++) {
      if (!isFunc[8][i]) setMod(8, i, false);
      if (!isFunc[i][8]) setMod(i, 8, false);
    }
    for (let i = 0; i < 8; i++) {
      if (!isFunc[8][size - 1 - i]) setMod(8, size - 1 - i, false);
      if (!isFunc[size - 1 - i][8]) setMod(size - 1 - i, 8, false);
    }

    // Version info for v >= 7
    if (ver >= 7) {
      const vbits = VERSION_INFO[ver];
      for (let i = 0; i < 18; i++) {
        const dark = ((vbits >>> i) & 1) === 1;
        const a = Math.floor(i / 3);
        const b = size - 11 + (i % 3);
        setMod(a, b, dark);
        setMod(b, a, dark);
      }
    }

    // Place data bits in zigzag
    const dataBits = [];
    for (let i = 0; i < codewords.length; i++) {
      const cw = codewords[i];
      for (let b = 7; b >= 0; b--) dataBits.push((cw >>> b) & 1);
    }

    let bitIdx = 0;
    let upward = true;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let step = 0; step < size; step++) {
        const r = upward ? (size - 1 - step) : step;
        for (let dx = 0; dx < 2; dx++) {
          const c = right - dx;
          if (!isFunc[r][c]) {
            mat[r][c] = bitIdx < dataBits.length ? dataBits[bitIdx++] : 0;
          }
        }
      }
      upward = !upward;
    }

    // Evaluate all 8 masks and pick lowest penalty
    const maskFn = [
      (r, c) => (r + c) % 2 === 0,
      (r, c) => r % 2 === 0,
      (r, c) => c % 3 === 0,
      (r, c) => (r + c) % 3 === 0,
      (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
      (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
      (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
      (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
    ];

    let bestMask = 0;
    let bestScore = Infinity;
    let bestMat = null;

    for (let m = 0; m < 8; m++) {
      const cand = mat.map(row => row.slice());
      const fn = maskFn[m];
      for (let r = 0; r < size; r++) {
        for (let c = 0; c < size; c++) {
          if (!isFunc[r][c] && fn(r, c)) cand[r][c] ^= 1;
        }
      }
      writeFormat(cand, size, FORMAT_L[m]);
      const score = penalty(cand, size);
      if (score < bestScore) {
        bestScore = score;
        bestMask = m;
        bestMat = cand;
      }
    }

    return { size, matrix: bestMat, version: ver, mask: bestMask };
  }

  function writeFormat(mat, size, fmt) {
    // Bit 14 (MSB) to bit 0 (LSB)
    const bit = i => (fmt >>> i) & 1;
    // Around top-left finder
    for (let i = 0; i <= 5; i++) mat[8][i] = bit(14 - i);
    mat[8][7] = bit(8);
    mat[8][8] = bit(7);
    mat[7][8] = bit(6);
    for (let i = 0; i <= 5; i++) mat[5 - i][8] = bit(5 - i);
    // Split across bottom-left and top-right
    for (let i = 0; i < 7; i++) mat[size - 1 - i][8] = bit(14 - i);
    for (let i = 0; i < 8; i++) mat[8][size - 8 + i] = bit(7 - i);
  }

  function penalty(mat, size) {
    let score = 0;
    // Rule 1: 5+ consecutive same color in row/col
    for (let r = 0; r < size; r++) {
      let runC = 1, runR = 1;
      for (let i = 1; i < size; i++) {
        if (mat[r][i] === mat[r][i - 1]) runC++;
        else { if (runC >= 5) score += 3 + (runC - 5); runC = 1; }
        if (mat[i][r] === mat[i - 1][r]) runR++;
        else { if (runR >= 5) score += 3 + (runR - 5); runR = 1; }
      }
      if (runC >= 5) score += 3 + (runC - 5);
      if (runR >= 5) score += 3 + (runR - 5);
    }
    // Rule 2: 2x2 blocks
    for (let r = 0; r < size - 1; r++) {
      for (let c = 0; c < size - 1; c++) {
        const v = mat[r][c];
        if (v === mat[r][c + 1] && v === mat[r + 1][c] && v === mat[r + 1][c + 1]) score += 3;
      }
    }
    // Rule 3: finder-like patterns
    const pat1 = [1,0,1,1,1,0,1,0,0,0,0];
    const pat2 = [0,0,0,0,1,0,1,1,1,0,1];
    for (let r = 0; r < size; r++) {
      for (let c = 0; c <= size - 11; c++) {
        let m1 = true, m2 = true, v1 = true, v2 = true;
        for (let k = 0; k < 11; k++) {
          if (mat[r][c + k] !== pat1[k]) m1 = false;
          if (mat[r][c + k] !== pat2[k]) m2 = false;
          if (mat[c + k][r] !== pat1[k]) v1 = false;
          if (mat[c + k][r] !== pat2[k]) v2 = false;
        }
        if (m1 || m2) score += 40;
        if (v1 || v2) score += 40;
      }
    }
    // Rule 4: dark ratio balance
    let dark = 0;
    for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) dark += mat[r][c];
    const pct = (dark * 100) / (size * size);
    score += Math.floor(Math.abs(pct - 50) / 5) * 10;
    return score;
  }

  function makeQR(text) {
    const bytes = new TextEncoder().encode(text);
    const { ver, codewords } = encodeData(bytes);
    return buildMatrix(ver, codewords);
  }

  function makeQRSVG(text, opts = {}) {
    const { size, matrix } = makeQR(text);
    const quiet = opts.quiet ?? 4;
    const total = size + quiet * 2;
    const fg = opts.fg || "#1d1d1b";
    const bg = opts.bg || "#ffffff";
    let d = "";
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (matrix[r][c]) {
          d += `M${c + quiet},${r + quiet}h1v1h-1z`;
        }
      }
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="${opts.px || 220}" height="${opts.px || 220}" shape-rendering="crispEdges" role="img" aria-label="Phone pairing QR code"><rect width="${total}" height="${total}" fill="${bg}"/><path d="${d}" fill="${fg}"/></svg>`;
  }

  root.QRCodeGen = { makeQR, makeQRSVG };
})(typeof window !== "undefined" ? window : globalThis);
