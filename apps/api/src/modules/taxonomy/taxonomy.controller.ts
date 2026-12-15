import { Controller, Get, Headers, Query, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import crypto from 'node:crypto';
import { DatabaseService } from '../../common/database.service';

function makeWeakEtag(payload: unknown): string {
  const hash = crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex').slice(0, 20);
  return `W/"${hash}"`;
}

@ApiTags('Taxonomy & Locations')
@Controller()
export class TaxonomyController {
  constructor(private readonly db: DatabaseService) {}

  @Get('taxonomy/roles')
  async getTaxonomy(
    @Headers('if-none-match') ifNoneMatch: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const [families, roles, skills, languages, synonyms] = await Promise.all([
      this.db.many(`SELECT * FROM job_families ORDER BY label_en ASC`),
      this.db.many(`SELECT r.*, f.slug AS family_slug, f.label_en AS family_label_en, f.label_hi AS family_label_hi
                    FROM role_titles r JOIN job_families f ON f.id = r.family_id
                    WHERE r.active = TRUE ORDER BY r.label_en ASC`),
      this.db.many(`SELECT * FROM skills WHERE active = TRUE ORDER BY label_en ASC`),
      this.db.many(`SELECT * FROM languages ORDER BY label ASC`),
      this.db.many(`SELECT * FROM taxonomy_synonyms ORDER BY entity_type, term`),
    ]);
    const payload = { families, roles, skills, languages, synonyms };
    const etag = makeWeakEtag(payload);
    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', 'public, max-age=300, stale-while-revalidate=600');
    if (ifNoneMatch && ifNoneMatch.trim() === etag) {
      res.status(304);
      return;
    }
    return payload;
  }

  @Get('taxonomy/cities')
  async getCities(
    @Headers('if-none-match') ifNoneMatch: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const cities = await this.db.many(`SELECT * FROM cities ORDER BY name ASC`);
    const localities = await this.db.many(`SELECT * FROM localities ORDER BY name ASC`);
    const payload = {
      cities: cities.map((c) => ({
        ...c,
        localities: localities.filter((l) => l.city_id === c.id),
      })),
    };
    const etag = makeWeakEtag(payload);
    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', 'public, max-age=300, stale-while-revalidate=600');
    if (ifNoneMatch && ifNoneMatch.trim() === etag) {
      res.status(304);
      return;
    }
    return payload;
  }

  @Get('locations/suggest')
  async suggestLocations(@Query('q') q = '') {
    const term = q.trim();
    if (!term) {
      const cities = await this.db.many(
        `SELECT id, name, name_hi, slug, state_code FROM cities ORDER BY name ASC LIMIT 10`,
      );
      const localities = await this.db.many(
        `SELECT l.id, l.name, l.name_hi, l.slug, l.latitude, l.longitude, c.id AS city_id, c.name AS city_name, c.name_hi AS city_name_hi, c.slug AS city_slug
         FROM localities l JOIN cities c ON c.id = l.city_id ORDER BY l.name ASC LIMIT 20`,
      );
      return { cities, localities };
    }
    const like = `%${term}%`;
    const cities = await this.db.many(
      `SELECT id, name, name_hi, slug, state_code FROM cities
       WHERE name ILIKE $1 OR name_hi ILIKE $1 OR slug ILIKE $1 LIMIT 10`,
      [like],
    );
    const localities = await this.db.many(
      `SELECT l.id, l.name, l.name_hi, l.slug, l.latitude, l.longitude, c.id AS city_id, c.name AS city_name, c.name_hi AS city_name_hi, c.slug AS city_slug
       FROM localities l JOIN cities c ON c.id = l.city_id
       WHERE l.name ILIKE $1 OR l.name_hi ILIKE $1 OR $2 = ANY(l.aliases)
       LIMIT 15`,
      [like, term.toLowerCase()],
    );
    return { cities, localities };
  }
}
