import { act, fireEvent, render, screen } from '@testing-library/react';
import InstallHighlander from '../InstallHighlander';

function nativePrompt() {
  return Object.assign(new Event('beforeinstallprompt'), {
    prompt: jest.fn().mockResolvedValue(undefined),
    userChoice: Promise.resolve({ outcome: 'accepted' }),
  });
}

function storePrompt(value: ReturnType<typeof nativePrompt> | null) {
  Object.assign(window, { __highlanderInstallPrompt: value });
}

beforeEach(() => {
  storePrompt(null);
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: jest.fn().mockReturnValue({
      matches: false,
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
    }),
  });
});

afterEach(() => storePrompt(null));

test('does not show instructions or an inactive install button', () => {
  render(<InstallHighlander />);
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
});

test('uses the native prompt captured before the login screen mounted', async () => {
  const event = nativePrompt();
  storePrompt(event);
  render(<InstallHighlander />);
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Instalar HIGHLANDER AI' }));
  });
  expect(event.prompt).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
});

test('shows the button when Chrome supplies a prompt after mount', () => {
  render(<InstallHighlander />);
  act(() => {
    storePrompt(nativePrompt());
    window.dispatchEvent(new Event('highlander-install-change'));
  });
  expect(screen.getByRole('button', { name: 'Instalar HIGHLANDER AI' })).toBeInTheDocument();
  act(() => {
    window.dispatchEvent(new Event('appinstalled'));
  });
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
});
