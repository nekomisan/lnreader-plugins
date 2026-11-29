import { Plugin } from '@/types/plugin';
import { defaultCover } from '@libs/defaultCover';
import { fetchApi } from '@libs/fetch';
import { FilterTypes } from '@libs/filterInputs';
import { NovelStatus } from '@libs/novelStatus';
import { load } from 'cheerio';

type Chapter = { title: string; slug: string; publishDate: string };

class WoopRead implements Plugin.PluginBase {
  id = 'woopread';
  name = 'WoopRead';
  site = 'https://woopread.com';
  icon = 'src/en/woopread/icon.png';
  version = '1.0.0';

  filters = {
    status: {
      label: 'Status',
      type: FilterTypes.Picker,
      value: 'Any',
      options: ['Any', 'Ongoing', 'Completed', 'Hiatus', 'Dropped'].map(
        value => ({ label: value, value }),
      ),
    },
    sortBy: {
      label: 'Sort by',
      type: FilterTypes.Picker,
      value: 'Popular',
      options: [
        { label: 'Most popular', value: 'Popular' },
        { label: 'Recently added', value: 'New' },
        { label: 'Highest rated', value: 'Rating' },
        { label: 'Most chapters', value: 'Chapters' },
        { label: 'Title (A–Z)', value: 'Name' },
      ],
    },
  } as const;

  resolveUrl = (path: string) => this.site + path;

  private async getPage(path: string) {
    const response = await fetchApi(this.resolveUrl(path));
    if (!response.ok)
      throw Object.assign(
        new Error(`WoopRead returned HTTP ${response.status}`),
        {
          response,
        },
      );
    return load(await response.text());
  }

  private async listNovels(path: string): Promise<Plugin.NovelItem[]> {
    const $ = await this.getPage(path);
    return $('main a[href^="/series/"]')
      .map((_, element) => {
        const card = $(element);
        const name = card.find('h2, h3').first().text().trim();
        const path = card.attr('href');
        if (!name || !path) return;
        const src = card.find('img').attr('src');
        const original = src?.match(/[?&]url=([^&]+)/)?.[1];
        const cover = original ? decodeURIComponent(original) : src;
        return {
          name,
          path,
          cover: cover?.startsWith('/')
            ? this.resolveUrl(cover)
            : cover || defaultCover,
        };
      })
      .get();
  }

  popularNovels(
    page: number,
    {
      filters,
      showLatestNovels,
    }: Plugin.PopularNovelsOptions<typeof this.filters>,
  ) {
    const sort = showLatestNovels ? 'New' : filters?.sortBy?.value || 'Popular';
    const status = filters?.status?.value || 'Any';
    return this.listNovels(
      `/browse?page=${page}&sortBy=${encodeURIComponent(sort)}&status=${encodeURIComponent(status)}`,
    );
  }

  searchNovels(term: string, page: number) {
    return this.listNovels(
      `/search?q=${encodeURIComponent(term.trim())}&page=${page}`,
    );
  }

  async parseNovel(path: string): Promise<Plugin.SourceNovel> {
    const $ = await this.getPage(path);
    // The rendered list collapses older groups. The chapter picker receives
    // the full, ordered index in the page's React server component stream.
    const stream = $('script')
      .map((_, script) => {
        const push = $(script)
          .html()
          ?.match(/^self\.__next_f\.push\((\[1,[\s\S]*\])\);?$/);
        return push ? JSON.parse(push[1])[1] : '';
      })
      .get()
      .join('');
    const index = stream.match(/"chapters":(\[[^\n]*?\]),"novelSlug":/);
    if (!index) throw new Error('WoopRead chapter index unavailable');
    const chapters: Chapter[] = JSON.parse(index[1]);
    const details = $('h1').first().parent();
    const field = (label: string) =>
      details
        .find('span')
        .filter((_, el) => $(el).text().trim() === label)
        .first()
        .next()
        .text()
        .trim();
    const status = field('Status:');
    const description = $('#novel-description-content');
    const summary = description
      .find('p')
      .map((_, p) => $(p).text().trim())
      .get()
      .join('\n\n');
    const rating = parseFloat(
      details.find('.lucide-star + span').first().text(),
    );
    return {
      name: details.find('h1').text().trim(),
      path,
      cover: $('meta[property="og:image"]').attr('content') || defaultCover,
      author: field('Author:'),
      summary: summary || description.text().trim(),
      genres: details
        .find('a[href^="/browse?genres="]')
        .map((_, a) => $(a).text())
        .get()
        .join(', '),
      status:
        (
          {
            Ongoing: NovelStatus.Ongoing,
            Completed: NovelStatus.Completed,
            Dropped: NovelStatus.Inactive,
            Hiatus: NovelStatus.OnHiatus,
          } as Record<string, string>
        )[status] || NovelStatus.Unknown,
      rating: Number.isFinite(rating) ? rating : undefined,
      chapters: chapters.map(chapter => ({
        name: chapter.title,
        path: `${path}/${chapter.slug}`,
        releaseTime: chapter.publishDate,
      })),
    };
  }

  async parseChapter(path: string): Promise<string> {
    const $ = await this.getPage(path);
    const paragraphs = $('main [data-paragraph-index]');
    paragraphs.find('button, script, style').remove();
    const content = paragraphs
      .map((_, p) => $(p).html())
      .get()
      .join('\n');
    if (!content.trim())
      throw new Error('Chapter text unavailable on WoopRead');
    return content;
  }
}

export default new WoopRead();
