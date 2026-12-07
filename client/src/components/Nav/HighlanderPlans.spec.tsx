import { render, screen, fireEvent, within } from '@testing-library/react';
import { HighlanderPlanCatalog } from './HighlanderPlans';

describe('HIGHLANDER plan catalog', () => {
  it('shows all five plans, Colombian prices and the preview notice', () => {
    render(<HighlanderPlanCatalog />);
    for (const name of ['Gratis', 'Básico', 'Plus', 'Pro', 'Business']) {
      expect(screen.getByRole('region', { name: 'Plan ' + name })).toBeInTheDocument();
    }
    expect(within(screen.getByRole('region', { name: 'Plan Plus' })).getByText(/49[.\s,]900/)).toBeInTheDocument();
    expect(screen.getByText(/No se realizan cobros/)).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('switches the displayed prices without purchasing a subscription', () => {
    render(<HighlanderPlanCatalog />);
    const select = screen.getByLabelText('País y moneda');
    fireEvent.change(select, { target: { value: 'MX' } });
    expect(within(screen.getByRole('region', { name: 'Plan Plus' })).getByText(/MXN\s*249|249\s*MXN/)).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Plan Pro 100' })).getByText(/1[,.\s]?100/)).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Plan Pro 200' })).getByText(/2[,.\s]?200/)).toBeInTheDocument();
    fireEvent.change(select, { target: { value: 'ES' } });
    expect(screen.getByRole('region', { name: 'Plan Pro' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Plan Business' })).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Plan Plus' })).getByText(/12,99\s*EUR|EUR\s*12,99/)).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
