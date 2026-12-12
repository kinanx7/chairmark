export const maxImportedShops = 100;
export const maxShopNameLength = 80;
export const maxShopAddressLength = 240;

const nameHeaders = /^(?:name|shop name|barbershop name|barber name|الاسم|اسم الصالون|اسم المحل|اسم الحلاق)$/iu;
const addressHeaders = /^(?:address|location|area|العنوان|الموقع|المنطقة)$/iu;
const tableDivider = /^:?-{3,}:?$/;

export function parseShopImport(value) {
  const shops = [];
  for (const [index, row] of value.split(/\r\n?|\n/).entries()) {
    const line = row.trim();
    if (!line) continue;
    const pipeTable = line.startsWith('|') || line.endsWith('|') || /\s\|\s/.test(line);
    const isTable = pipeTable || line.includes('\t');
    const cells = pipeTable ? line.split(/(?<!\\)\|/u) : line.split('\t');
    if (pipeTable && cells[0] === '') cells.shift();
    if (pipeTable && cells.at(-1) === '') cells.pop();
    const [name = '', area = ''] = cells.map((cell) => cell.replace(/\\\|/g, '|').trim().replace(/\s+/g, ' '));
    if (isTable && cells.length > 0 && cells.length <= 2 && cells.every((cell) => tableDivider.test(cell.trim()))) continue;
    if (isTable && cells.length === 2 && nameHeaders.test(name) && addressHeaders.test(area)) continue;
    if (!name || cells.length > 2 || name.length > maxShopNameLength || area.length > maxShopAddressLength) {
      return { shops, invalidLine: index + 1 };
    }
    shops.push({ name, area });
  }
  return { shops, invalidLine: null };
}
