import React from 'react';

/**
 * Standard Code 128 (Subset B) Barcode Patterns
 * Each pattern consists of alternating widths of bars and spaces (3 bars, 3 spaces).
 * Pattern 106 is the Stop pattern (4 bars, 3 spaces, plus 1 terminal bar).
 */
const CODE128_PATTERNS: string[] = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213',
  '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132',
  '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211',
  '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313',
  '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331',
  '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111',
  '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214',
  '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
  '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141',
  '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141',
  '114131', '311141', '411131', '211412', '211214', '211232', '2331112'
];

const START_CODE_B = 104;
const STOP_CODE = 106;

export interface BarcodeBar {
  x: number;
  width: number;
}

export interface BarcodeRenderData {
  bars: BarcodeBar[];
  totalWidth: number;
  height: number;
  text: string;
}

/**
 * Encodes an alphanumeric string into Code 128 (Subset B) bar elements.
 */
export function encodeCode128(text: string, barHeight = 50, narrowBarWidth = 2, quietZone = 20): BarcodeRenderData {
  const cleanText = text.trim() || 'BALAJI';
  const codes: number[] = [START_CODE_B];
  let checksum = START_CODE_B;

  for (let i = 0; i < cleanText.length; i++) {
    const charCode = cleanText.charCodeAt(i);
    // Code 128 Subset B covers ASCII 32 to 127
    const codeVal = charCode >= 32 && charCode <= 126 ? charCode - 32 : 0;
    codes.push(codeVal);
    checksum += (i + 1) * codeVal;
  }

  // Checksum modulo 103
  codes.push(checksum % 103);
  codes.push(STOP_CODE);

  const bars: BarcodeBar[] = [];
  let currentX = quietZone;

  codes.forEach((codeIdx, cPos) => {
    const pattern = CODE128_PATTERNS[codeIdx] || CODE128_PATTERNS[0];
    const isStop = cPos === codes.length - 1;

    for (let p = 0; p < pattern.length; p++) {
      const w = parseInt(pattern[p], 10) * narrowBarWidth;
      const isBar = p % 2 === 0; // Even positions are black bars, odd are white spaces

      if (isBar) {
        bars.push({ x: currentX, width: w });
      }
      currentX += w;
    }

    // Add termination bar for stop code
    if (isStop) {
      bars.push({ x: currentX, width: 2 * narrowBarWidth });
      currentX += 2 * narrowBarWidth;
    }
  });

  currentX += quietZone;

  return {
    bars,
    totalWidth: currentX,
    height: barHeight,
    text: cleanText,
  };
}

/**
 * React Component to render pure vector SVG barcode with crisp lines
 */
export function BarcodeSvg({
  text,
  height = 55,
  narrowBarWidth = 2,
  showText = true,
  className = '',
  textColor = 'currentColor',
}: {
  text: string;
  height?: number;
  narrowBarWidth?: number;
  showText?: boolean;
  className?: string;
  textColor?: string;
}) {
  const { bars, totalWidth } = encodeCode128(text, height, narrowBarWidth, 15);
  const totalSvgHeight = showText ? height + 20 : height;

  return (
    <svg
      viewBox={`0 0 ${totalWidth} ${totalSvgHeight}`}
      className={`inline-block select-none ${className}`}
      style={{ maxWidth: '100%', height: 'auto' }}
      xmlns="http://www.w3.org/2000/svg"
    >
      {/* Black bars */}
      {bars.map((bar, i) => (
        <rect
          key={i}
          x={bar.x}
          y={0}
          width={bar.width}
          height={height}
          fill="#000000"
        />
      ))}

      {/* Human readable text below barcode */}
      {showText && (
        <text
          x={totalWidth / 2}
          y={height + 15}
          textAnchor="middle"
          fontSize="13"
          fontWeight="bold"
          fontFamily="monospace"
          fill={textColor}
          letterSpacing="2"
        >
          {text}
        </text>
      )}
    </svg>
  );
}

/**
 * Download Barcode as SVG file
 */
export function downloadBarcodeSvg(text: string, filename?: string) {
  const { bars, totalWidth, height } = encodeCode128(text, 60, 2, 20);
  const svgHeight = height + 22;

  const svgContent = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${totalWidth} ${svgHeight}" width="${totalWidth}" height="${svgHeight}">
  <rect width="100%" height="100%" fill="#ffffff" />
  ${bars.map(b => `<rect x="${b.x}" y="5" width="${b.width}" height="${height}" fill="#000000" />`).join('\n  ')}
  <text x="${totalWidth / 2}" y="${height + 20}" text-anchor="middle" font-size="14" font-weight="bold" font-family="monospace" fill="#000000" letter-spacing="2">${text}</text>
</svg>`;

  const blob = new Blob([svgContent], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename || `barcode-${text.replace(/\s+/g, '_')}.svg`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
