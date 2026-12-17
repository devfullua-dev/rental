// Кеш публічних, незалежних від дат даних у Redis: база каталогу і модель.
// Ключі низькокардинальні (без дат і користувачів); доступність рахується наживо з PostgreSQL.
import { type CatalogBase, type CacheStore, type Db, cacheKey, loadCatalogBase, loadModelDetail } from "@rental/db";
import type { ModelDetail } from "@rental/contracts";
import { Inject, Injectable } from "@nestjs/common";
import type { ApiConfig } from "./config/env.ts";
import { CACHE, CONFIG, DB } from "./tokens.ts";

@Injectable()
export class CatalogCache {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CACHE) private readonly cache: CacheStore,
    @Inject(CONFIG) private readonly config: ApiConfig,
  ) {}

  base(): Promise<CatalogBase> {
    return this.cache.remember(cacheKey("catalog", "base"), this.config.CACHE_TTL_SECONDS, ["catalog-base"], () => loadCatalogBase(this.db));
  }

  model(id: string): Promise<ModelDetail> {
    return this.cache.remember(cacheKey("model", id), this.config.CACHE_TTL_SECONDS, [`model:${id}`], () => loadModelDetail(this.db, id));
  }
}
