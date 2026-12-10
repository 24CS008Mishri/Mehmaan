import { normalize, spokenNumber } from '../voice/parse';

// Normalize package measurements before parsing item counts. A capacity is
// carried with the catalog name so its number cannot become a quantity.
export function normalizePackageWording(source: string) {
  const bottle = '(?:(?:પાણીની|પાણી|water|paani ki|pani ki) )?(?:બોટલો?|bottles?)';
  const litre = '(?:લિટર|લીટર|liter|litre)(?:ની|નો|નું|ની?\\s+)?';
  return source
    .replace(/[૦-૯]/gu, (digit) => normalize(digit))
    .replace(/પાણીની\s+([\p{L}\p{M}\p{N}]+)\s+(બોટલો?)/gu, (match, token: string, product: string) =>
      spokenNumber(token) === undefined ? match : `${token} પાણીની ${product}`)
    .replace(new RegExp(`(?:એક|1|one|ek) ${litre}\\s+(?:([઀-૿]+|\\d{1,3})\\s+)?${bottle}`, 'giu'),
      (_match, quantity?: string) => `${quantity && spokenNumber(quantity) !== undefined ? quantity + ' ' : ''}1 litre water bottle`)
    .replace(new RegExp(`(?:નાની )?(?:અડધ[ાોીું]+|half|aadha) ${litre}\\s+${bottle}`, 'giu'), '500 ml water bottle')
    .replace(new RegExp(`પાણીની\\s+(મોટી|નાની)\\s+બોટલો?`, 'gu'), (_, size) => `${size === 'મોટી' ? 'large' : 'small'} water bottle`)
    .replace(/(?:एक|1) (?:लीटर(?: की)? पानी की बोतल[\p{L}\p{M}]*|लिटरच्या पाण्याच्या बाटल[\p{L}\p{M}]*)|(?:ஒரு|1) லிட்டர் தண்ணீர் பாட்டில்[\p{L}\p{M}]*/gu, '1 litre water bottle');
}

export function localizedStockIntent(text: string) {
  const words = normalize(text);
  const stock = /સ્ટોક|જથ્થો|स्टॉक|साठ[ा्य]|இருப்பில்|இருப்பு|\bstock (?:ma|maa|ketlo|ketlu)\b/u;
  if (!stock.test(words)) return;
  const product = normalizePackageWording(words)
    .replace(/bottle(?:નો|ની|નું|ના)(?=\s|$)/gu, 'bottle');
  const mutation = /(?:સ્ટોકમાં|જથ્થામાં) (?:ઉમેરો|ઉમેરી દો|વધારો)$|(?:स्टॉक|साठ्यात) (?:में )?(?:जोड़ें|जोडा|बढ़ाएं)|இருப்பில் (?:சேர்க்கவும்|சேருங்கள்)$|\bstock (?:ma|maa) (?:umero|umeri do)$/u;
  if (mutation.test(words) && !/નથી|નહીં|ન ઉમેર|જો\s|नहीं|नको|अगर|जर\s|வேண்டாம்|செய்யாத|என்றால்|\b(?:not|dont|if|unless)\b/u.test(words) && !/[?？]/u.test(text)) {
    if (/[-−]\s*[\p{N}]|\b(?:minus|negative)\b|માઇનસ|ऋण|எதிர்மறை/iu.test(text)) return { kind: 'quantity' as const };
    const quantities = [...product.replace(/\b\d+\s*(?:ml|litre|l)\b/gu, '').matchAll(/[\p{L}\p{M}\p{N}]+/gu)]
      .flatMap(([token]) => spokenNumber(token) ?? []);
    if (quantities.length === 1 && quantities[0] > 0) return { kind: 'receive' as const, product, quantity: quantities[0] };
    return { kind: 'quantity' as const };
  }
  if (/કેટલ|જણાવો|બતાવો|कितन|किती|दाखवा|எத்தனை|எவ்வளவு|\b(?:ketlo|ketlu|ketla)\b/u.test(words)) return { kind: 'read' as const, product };
}
