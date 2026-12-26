/**
 * Safe recursive-descent arithmetic evaluator.
 * Never uses eval() or dynamic Function execution.
 */
export function evaluateSafeMath(raw: string): number {
  const src = raw.replace(/\s+/g, '').replace(/×/g, '*').replace(/÷/g, '/');
  if (!src || !/^[0-9.+\-*/()]+$/.test(src)) {
    throw new Error('Unsupported characters in calculation');
  }
  let pos = 0;

  function parseExpression(): number {
    let left = parseTerm();
    while (pos < src.length) {
      const ch = src[pos];
      if (ch === '+') {
        pos += 1;
        left += parseTerm();
      } else if (ch === '-') {
        pos += 1;
        left -= parseTerm();
      } else {
        break;
      }
    }
    return left;
  }

  function parseTerm(): number {
    let left = parseFactor();
    while (pos < src.length) {
      const ch = src[pos];
      if (ch === '*') {
        pos += 1;
        left *= parseFactor();
      } else if (ch === '/') {
        pos += 1;
        const divisor = parseFactor();
        if (divisor === 0) throw new Error('Cannot divide by zero');
        left /= divisor;
      } else {
        break;
      }
    }
    return left;
  }

  function parseFactor(): number {
    if (src[pos] === '(') {
      pos += 1;
      const val = parseExpression();
      if (src[pos] !== ')') throw new Error('Missing closing parenthesis');
      pos += 1;
      return val;
    }
    let sign = 1;
    if (src[pos] === '+' || src[pos] === '-') {
      sign = src[pos] === '-' ? -1 : 1;
      pos += 1;
    }
    const start = pos;
    while (pos < src.length && /[0-9.]/.test(src[pos])) {
      pos += 1;
    }
    if (start === pos) throw new Error('Expected a number');
    const num = Number(src.slice(start, pos));
    if (!Number.isFinite(num)) throw new Error('Invalid number');
    return sign * num;
  }

  const result = parseExpression();
  if (pos !== src.length || !Number.isFinite(result)) {
    throw new Error('Could not parse the complete expression');
  }
  return result;
}

export function formatMathResult(value: number): string {
  if (Number.isInteger(value)) return value.toLocaleString('en-US');
  return Number(value.toFixed(6)).toString();
}

const LENGTH_TO_METERS: Record<string, number> = {
  m: 1, meter: 1, meters: 1, metre: 1, metres: 1,
  km: 1000, kilometer: 1000, kilometers: 1000, kilometre: 1000, kilometres: 1000,
  cm: 0.01, centimeter: 0.01, centimeters: 0.01,
  mm: 0.001, millimeter: 0.001, millimeters: 0.001,
  mi: 1609.344, mile: 1609.344, miles: 1609.344,
  ft: 0.3048, foot: 0.3048, feet: 0.3048,
  in: 0.0254, inch: 0.0254, inches: 0.0254,
  yd: 0.9144, yard: 0.9144, yards: 0.9144,
};

const WEIGHT_TO_KG: Record<string, number> = {
  kg: 1, kilo: 1, kilos: 1, kilogram: 1, kilograms: 1,
  g: 0.001, gram: 0.001, grams: 0.001,
  lb: 0.45359237, lbs: 0.45359237, pound: 0.45359237, pounds: 0.45359237,
  oz: 0.028349523125, ounce: 0.028349523125, ounces: 0.028349523125,
};

export function tryUnitConversion(text: string): string | null {
  const match = text.match(
    /(?:convert\s+)?(-?\d+(?:\.\d+)?)\s*(°?\s*[a-zA-Z]+)\s+(?:to|in|into)\s+(°?\s*[a-zA-Z]+)/i
  );
  if (!match) return null;

  const value = Number(match[1]);
  const fromRaw = match[2].replace(/[°\s]/g, '').toLowerCase();
  const toRaw = match[3].replace(/[°\s]/g, '').toLowerCase();

  // Temperature
  const tempAlias = (u: string) => {
    if (['c', 'celsius', 'centigrade'].includes(u)) return 'c';
    if (['f', 'fahrenheit'].includes(u)) return 'f';
    if (['k', 'kelvin'].includes(u)) return 'k';
    return null;
  };
  const tf = tempAlias(fromRaw);
  const tt = tempAlias(toRaw);
  if (tf && tt) {
    let celsius = value;
    if (tf === 'f') celsius = ((value - 32) * 5) / 9;
    if (tf === 'k') celsius = value - 273.15;
    let out = celsius;
    if (tt === 'f') out = (celsius * 9) / 5 + 32;
    if (tt === 'k') out = celsius + 273.15;
    return `${value}°${tf.toUpperCase()} is ${Number(out.toFixed(2))}°${tt.toUpperCase()}.`;
  }

  // Length
  if (LENGTH_TO_METERS[fromRaw] && LENGTH_TO_METERS[toRaw]) {
    const out = (value * LENGTH_TO_METERS[fromRaw]) / LENGTH_TO_METERS[toRaw];
    return `${value} ${fromRaw} is ${Number(out.toFixed(4))} ${toRaw}.`;
  }

  // Weight
  if (WEIGHT_TO_KG[fromRaw] && WEIGHT_TO_KG[toRaw]) {
    const out = (value * WEIGHT_TO_KG[fromRaw]) / WEIGHT_TO_KG[toRaw];
    return `${value} ${fromRaw} is ${Number(out.toFixed(4))} ${toRaw}.`;
  }

  return null;
}
