export type MenuCategory = 'Beverage' | 'Snack' | 'Meal' | 'Bedding' | 'Toiletry';

export interface MenuItem {
  id: string;
  englishName: string;
  hindiName: string;
  aliases: readonly string[];
  category: MenuCategory;
  price: `₹${number}` | null;
  stock: number;
  volumeMl?: number;
  unit?: string;
  temperature?: 'hot' | 'cold';
  recommendationRank?: number;
}

export const menu: readonly MenuItem[] = [
  { id: 'chai', englishName: 'Chai', hindiName: 'चाय', aliases: ['chai', 'cutting', 'garam chai'], category: 'Beverage', price: '₹25', stock: 40, temperature: 'hot' },
  { id: 'tea', englishName: 'Tea', hindiName: 'टी', aliases: ['tea'], category: 'Beverage', price: '₹60', stock: 30, unit: 'serving', temperature: 'hot', recommendationRank: 2 },
  { id: 'coffee', englishName: 'Coffee', hindiName: 'कॉफ़ी', aliases: ['coffee', 'garam coffee', 'कॉफी', 'કૉફી', 'કોફી'], category: 'Beverage', price: '₹90', stock: 30, unit: 'serving', temperature: 'hot', recommendationRank: 3 },
  { id: 'water-bottle', englishName: 'Water bottle', hindiName: 'पानी की बोतल', aliases: ['paani', 'pani ki bottle', 'paani bottle', 'bottle of water', '500 ml', '500 ml water', '500 ml water bottle', '500 ml bottle of water', 'water bottle 500 ml', 'half litre water bottle'], category: 'Beverage', price: '₹20', stock: 60, unit: 'bottle', volumeMl: 500, recommendationRank: 1 },
  { id: 'water-bottle-1l', englishName: 'Water bottle 1 L', hindiName: 'एक लीटर पानी की बोतल', aliases: ['water', 'water bottle', 'bottle of water', '1 l', '1 litre', 'one litre', '1 litre water bottle', 'one litre water bottle', '1 l water bottle', '1 litre bottle of water', 'pani ni moti bottle', 'paani ni moti bottle', 'પાણીની મોટી બોટલ'], category: 'Beverage', price: '₹40', stock: 5, unit: 'bottle', volumeMl: 1000 },
  { id: 'sweet-lassi', englishName: 'Sweet lassi', hindiName: 'मीठी लस्सी', aliases: ['lassi', 'meethi lassi'], category: 'Beverage', price: '₹65', stock: 16 },
  { id: 'lime-soda', englishName: 'Fresh lime soda', hindiName: 'नींबू सोडा', aliases: ['nimbu soda', 'neembu soda'], category: 'Beverage', price: '₹55', stock: 20 },
  { id: 'buttermilk', englishName: 'Buttermilk', hindiName: 'छाछ', aliases: ['chaas', 'chhachh'], category: 'Beverage', price: '₹35', stock: 18 },
  { id: 'paneer-sandwich', englishName: 'Paneer sandwich', hindiName: 'पनीर सैंडविच', aliases: ['paneer sandwich', 'paneer wala sandwich'], category: 'Snack', price: '₹110', stock: 12 },
  { id: 'sandwich', englishName: 'Sandwich', hindiName: 'सैंडविच', aliases: ['sandwich'], category: 'Snack', price: '₹150', stock: 3, recommendationRank: 1 },
  { id: 'maggi', englishName: 'Masala Maggi', hindiName: 'मसाला मैगी', aliases: ['maggi', 'masala maggi'], category: 'Snack', price: '₹70', stock: 24 },
  { id: 'samosa', englishName: 'Potato samosa', hindiName: 'आलू समोसा', aliases: ['samosa', 'aloo samosa'], category: 'Snack', price: '₹30', stock: 20 },
  { id: 'poha', englishName: 'Poha', hindiName: 'पोहा', aliases: ['poha', 'kanda poha'], category: 'Snack', price: '₹55', stock: 15 },
  { id: 'dhokla', englishName: 'Dhokla', hindiName: 'ढोकला', aliases: ['dhokla', 'khaman dhokla'], category: 'Snack', price: '₹60', stock: 14 },
  { id: 'pakoras', englishName: 'Onion pakoras', hindiName: 'प्याज़ के पकौड़े', aliases: ['pyaz pakode', 'kanda bhaji'], category: 'Snack', price: '₹75', stock: 12 },
  { id: 'dal-chawal', englishName: 'Dal-chawal', hindiName: 'दाल-चावल', aliases: ['dal chawal', 'dal-chawal', 'daal bhaat'], category: 'Meal', price: '₹130', stock: 18 },
  { id: 'masala-dosa', englishName: 'Masala dosa', hindiName: 'मसाला डोसा', aliases: ['masala dosa', 'aloo wala dosa'], category: 'Meal', price: '₹120', stock: 16 },
  { id: 'idli-sambar', englishName: 'Idli and sambar', hindiName: 'इडली-सांभर', aliases: ['idli sambar', 'idli sambhar'], category: 'Meal', price: '₹85', stock: 16 },
  { id: 'aloo-paratha', englishName: 'Potato paratha', hindiName: 'आलू का पराठा', aliases: ['aloo paratha', 'aloo ka paratha'], category: 'Meal', price: '₹95', stock: 14 },
  { id: 'chole-bhature', englishName: 'Chole bhature', hindiName: 'छोले भटूरे', aliases: ['chole bhature', 'chhole bhature'], category: 'Meal', price: '₹145', stock: 12 },
  { id: 'veg-thali', englishName: 'Vegetarian thali', hindiName: 'शाकाहारी थाली', aliases: ['veg thali', 'shakahari thali'], category: 'Meal', price: '₹180', stock: 15 },
  { id: 'extra-blanket', englishName: 'Extra blanket', hindiName: 'अतिरिक्त कंबल', aliases: ['kambal', 'extra kambal'], category: 'Bedding', price: '₹0', stock: 8 },
  { id: 'pillow', englishName: 'Pillow', hindiName: 'तकिया', aliases: ['takiya', 'extra takiya'], category: 'Bedding', price: '₹0', stock: 10 },
  { id: 'towel', englishName: 'Towel', hindiName: 'तौलिया', aliases: ['tauliya', 'toliya', 'nahane ka towel'], category: 'Toiletry', price: '₹0', stock: 24 },
  { id: 'toothbrush', englishName: 'Toothbrush', hindiName: 'दाँतों का ब्रश', aliases: ['toothbrush', 'daant ka brush'], category: 'Toiletry', price: '₹25', stock: 20 },
  { id: 'toothbrush-kit', englishName: 'Toothbrush kit', hindiName: 'टूथब्रश किट', aliases: ['toothbrush kit', 'toothbrush set', 'toothbrush and toothpaste kit'], category: 'Toiletry', price: null, stock: 0 },
  { id: 'toothpaste', englishName: 'Toothpaste', hindiName: 'दंतमंजन', aliases: ['toothpaste', 'daant ka paste'], category: 'Toiletry', price: '₹30', stock: 18 },
  { id: 'soap', englishName: 'Bath soap', hindiName: 'नहाने का साबुन', aliases: ['sabun', 'nahane ka sabun'], category: 'Toiletry', price: '₹0', stock: 32 },
  { id: 'shampoo', englishName: 'Shampoo sachet', hindiName: 'शैम्पू की पुड़िया', aliases: ['shampoo', 'shampoo ki pudiya'], category: 'Toiletry', price: '₹10', stock: 30 },
];

export function lookupMenuItemByAlias(alias: string): MenuItem | undefined {
  const normalized = alias.trim().toLowerCase();
  return menu.find((item) => item.aliases.includes(normalized));
}
