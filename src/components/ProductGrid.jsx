import { memo } from "react";
import { getProductStock } from "../context/AppContext";
import { Badge, Money } from "./ui";

// Cart inputs should not rebuild every product card or recount every IMEI.
const ProductGrid = memo(function ProductGrid({ products, onSelect }) {
  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 gap-3">
      {products.map((product) => {
        const available = getProductStock(product);
        const outOfStock = available <= 0;
        const lowStock = !outOfStock && available <= Number(product.minStockAlert || 0);
        return (
          <button type="button" key={product.id} onClick={() => onSelect(product)} disabled={outOfStock}
            className={`text-left p-3 rounded-2xl border bg-surface flex flex-col gap-1 min-h-[7.5rem] transition-colors ${
              outOfStock ? "border-line opacity-60 cursor-not-allowed" : "border-line shadow-card hover:border-brand-300 hover:bg-brand-50/40 cursor-pointer"
            }`}>
            <span className="font-semibold text-ink text-sm leading-snug line-clamp-2">{product.name}</span>
            <span className="text-xs text-muted truncate">{[product.brand, product.model].filter(Boolean).join(" ") || " "}</span>
            <span className="mt-auto pt-2 flex flex-wrap items-center justify-between gap-1.5">
              <Money amount={product.salePrice} className="text-sm font-semibold text-ink" />
              <Badge tone={outOfStock ? "khata" : lowStock ? "saffron" : "paid"}>
                {outOfStock ? "Out of stock" : `${available} left`}
              </Badge>
            </span>
          </button>
        );
      })}
    </div>
  );
});

export default ProductGrid;
