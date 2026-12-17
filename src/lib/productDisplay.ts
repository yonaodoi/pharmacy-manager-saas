type ProductNameParts = {
  name?: string | null;
  brand_name?: string | null;
  strength?: string | null;
};

export function productNameWithBrand(product: ProductNameParts): string {
  const name = String(product.name || '').trim();
  const brand = String(product.brand_name || '').trim();
  if (!brand || name.toLowerCase().includes(brand.toLowerCase())) return name;
  return `${name} (${brand})`;
}

export function productDisplayName(product: ProductNameParts): string {
  const name = productNameWithBrand(product);
  const strength = String(product.strength || '').trim();
  if (!strength || name.toLowerCase().includes(strength.toLowerCase())) return name;
  return `${name} ${strength}`;
}
