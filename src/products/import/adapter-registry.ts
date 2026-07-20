import { TaobaoProductSourceAdapter } from "./taobao-adapter.js";
import { StoreApiProductSourceAdapter } from "./store-api-adapter.js";
import type { ProductSourceAdapter, ProductSourceKind } from "./product-source-adapter.js";

export class ProductSourceAdapterRegistry {
  private readonly adapters = new Map<ProductSourceKind, ProductSourceAdapter>();

  public constructor(adapters: ProductSourceAdapter[] = [new TaobaoProductSourceAdapter(), new StoreApiProductSourceAdapter()]) {
    for (const adapter of adapters) {
      this.adapters.set(adapter.kind, adapter);
    }
  }

  public get(kind: ProductSourceKind): ProductSourceAdapter | undefined {
    return this.adapters.get(kind);
  }

  public capabilities() {
    const kinds: ProductSourceKind[] = ["taobao", "jd", "pdd", "1688", "custom_text", "store_api"];
    return kinds.map((kind) => {
      const adapter = this.adapters.get(kind);
      return {
        kind,
        enabled: adapter?.isEnabled() ?? false,
        disabledReason: adapter === undefined ? "即将支持" : undefined
      };
    });
  }
}

export function createProductSourceAdapterRegistry(): ProductSourceAdapterRegistry {
  return new ProductSourceAdapterRegistry();
}
