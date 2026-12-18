import { beforeEach, describe, expect, it, vi } from 'vitest';
import { indexTopics, linkedProductNames, loadWikiTopics, resetWikiTopics, topicFor } from './wikiTopics';
import { highlightProductNames, WIKI_LINKED_CLASS } from '../../utils/formatting';

const getWikiTopics = vi.fn();
vi.mock('../../services/api/personal-sources.api', () => ({ getWikiTopics: () => getWikiTopics() }));

const topics = {
  found: true,
  products: [{ name: 'Stream Hub', slug: 'Stream Hub', title: 'Stream Hub', url: '/wiki/Stream%20Hub', is_competitor: false }],
  tags: [{ name: 'Replication', slug: 'features/Replication', title: 'Replication', url: '/wiki/features%2FReplication' }],
};

describe('products and tags with a wiki page', () => {
  beforeEach(() => {
    getWikiTopics.mockReset();
    resetWikiTopics();
  });

  it('finds the page of a product or tag whatever the case', () => {
    const index = indexTopics(topics);
    expect(topicFor(index, 'products', 'stream hub')?.slug).toBe('Stream Hub');
    expect(topicFor(index, 'tags', ' REPLICATION ')?.slug).toBe('features/Replication');
    expect(topicFor(index, 'tags', 'Stream Hub')?.slug).toBe('Stream Hub'); // a tag equal to a product name
    expect(topicFor(index, 'products', 'Replication')).toBeUndefined();     // a tag is no product
    expect(topicFor(index, 'products', 'Data Catalog')).toBeUndefined();
    expect(topicFor(null, 'tags', 'Replication')).toBeUndefined();
    expect(topicFor(index, 'tags', null)).toBeUndefined();
    expect([...linkedProductNames(index)]).toEqual(['stream hub']);
    expect(linkedProductNames(null).size).toBe(0);
  });

  it('marks the pills of products with a page in note text', () => {
    const products = [{ id: 1, product_name: 'Stream Hub', is_competitor: false }, { id: 2, product_name: 'Data Catalog', is_competitor: true }];
    const out = highlightProductNames('Stream Hub and Data Catalog', products, linkedProductNames(indexTopics(topics)));
    expect(out).toContain(`<span class="product-highlight ${WIKI_LINKED_CLASS}">Stream Hub</span>`);
    expect(out).toContain('<span class="product-highlight-competitor">Data Catalog</span>');
    expect(highlightProductNames('Stream Hub', products)).toBe('<span class="product-highlight">Stream Hub</span>');
  });

  it('asks the server once a minute and again after a failure', async () => {
    getWikiTopics.mockResolvedValue(topics);
    const a = await loadWikiTopics(1_000);
    const b = await loadWikiTopics(30_000);
    expect(a).toBe(b);
    expect(getWikiTopics).toHaveBeenCalledTimes(1);
    await loadWikiTopics(70_000);
    expect(getWikiTopics).toHaveBeenCalledTimes(2);
    resetWikiTopics();
    getWikiTopics.mockRejectedValueOnce(new Error('off'));
    expect(await loadWikiTopics(80_000)).toBeNull();
    getWikiTopics.mockResolvedValue(topics);
    expect((await loadWikiTopics(81_000))?.products.size).toBe(1);
  });
});
