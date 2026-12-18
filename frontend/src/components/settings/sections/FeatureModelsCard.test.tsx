import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const getFeatureModels = vi.fn();
const saveFeatureModels = vi.fn();
vi.mock('../../../services/api/ai-settings.api', () => ({
  getFeatureModels: (...a: unknown[]) => getFeatureModels(...a),
  saveFeatureModels: (...a: unknown[]) => saveFeatureModels(...a),
}));

import { FeatureModelsCard } from './FeatureModelsCard';

// These tests drive the component through a native <select>; BxSelect's own menu has its own tests (BxSelect.test.tsx).
vi.mock('../../common/BxSelect', async (orig) => ({
  ...(await orig<typeof import('../../common/BxSelect')>()),
  default: (p: import('react').SelectHTMLAttributes<HTMLSelectElement> & { triggerIcon?: unknown }) => {
    const { triggerIcon: _icon, ...rest } = p;
    return <select {...rest} />;
  },
}));


const data = (enabled: boolean) => ({
  enabled,
  features: [
    { id: 'summary', label: 'Summary', description: 'Note summaries', provider_id: 'ollama', model: 'gemma4' },
    { id: 'title', label: 'Title', description: 'Note titles', provider_id: 'ollama', model: 'gemma4' },
  ],
  providers: [
    { id: 'ollama', label: 'Ollama', kind: 'ollama', models: ['gemma4'] },
    { id: 'claude', label: 'Claude', kind: 'anthropic', models: ['sonnet', 'haiku'] },
  ],
});
const renderCard = () => render(<MemoryRouter><FeatureModelsCard /></MemoryRouter>);

beforeEach(() => vi.clearAllMocks());

describe('FeatureModelsCard', () => {
  it('renders one row per feature', async () => {
    getFeatureModels.mockResolvedValue(data(true));
    renderCard();
    expect(await screen.findByText('Summary')).toBeTruthy();
    expect(screen.getByText('Note titles')).toBeTruthy();
  });

  it('is disabled with a note when external models are off', async () => {
    getFeatureModels.mockResolvedValue(data(false));
    renderCard();
    expect(await screen.findByText(/Only the local model is used/)).toBeTruthy();
    expect((screen.getByLabelText('Summary provider') as HTMLSelectElement).disabled).toBe(true);
    expect(screen.getByRole('link', { name: 'Admin' }).getAttribute('href')).toBe('/settings?section=admin&anchor=features&feature=ai_external_features');
  });

  it('saves on change and warns about external providers', async () => {
    getFeatureModels.mockResolvedValue(data(true));
    const saved = data(true);
    saved.features[0] = { ...saved.features[0], provider_id: 'claude', model: 'sonnet' };
    saveFeatureModels.mockResolvedValue(saved);
    renderCard();
    fireEvent.change(await screen.findByLabelText('Summary provider'), { target: { value: 'claude' } });
    await waitFor(() => expect(saveFeatureModels).toHaveBeenCalledWith({
      summary: { provider_id: 'claude', model: 'sonnet' },
      title: { provider_id: 'ollama', model: 'gemma4' },
    }));
    expect(await screen.findByText('Saved')).toBeTruthy();
    expect(screen.getByText('Text goes to Claude')).toBeTruthy();
  });

  it('chooses a global default provider and shows which features use it', async () => {
    const withDefault = (provider: string | null) => ({
      ...data(true),
      default: { provider_id: provider, model: provider ? 'sonnet' : null },
      features: [
        { id: 'summary', label: 'Summary', description: 'Note summaries', provider_id: null, model: null },
        { id: 'title', label: 'Title', description: 'Note titles', provider_id: 'ollama', model: 'gemma4' },
      ],
    });
    getFeatureModels.mockResolvedValue(withDefault(null));
    saveFeatureModels.mockResolvedValue(withDefault('claude'));
    renderCard();
    fireEvent.change(await screen.findByLabelText('Default provider'), { target: { value: 'claude' } });
    await waitFor(() => expect(saveFeatureModels).toHaveBeenCalledWith(
      { summary: { provider_id: null, model: null }, title: { provider_id: 'ollama', model: 'gemma4' } },
      { provider_id: 'claude', model: 'sonnet' },
    ));
    // the feature without a route now shows the default; the one set to Ollama stays local
    expect((screen.getByLabelText('Summary provider') as HTMLSelectElement).value).toBe('');
    expect((screen.getByLabelText('Title provider') as HTMLSelectElement).value).toBe('ollama');
    expect(screen.getAllByText('Text goes to Claude').length).toBeGreaterThan(0);
  });
});
