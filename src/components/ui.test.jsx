import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ListRow, SegmentedControl, SwitchRow } from './ui.jsx';

afterEach(cleanup);

/** Render inside a form whose submit we can watch. */
function inForm(ui) {
  const onSubmit = vi.fn((e) => e.preventDefault());
  render(<form onSubmit={onSubmit}>{ui}</form>);
  return onSubmit;
}

const OPTIONS = [
  { value: 'barbell', label: 'Barbell' },
  { value: 'machine', label: 'Machine' },
];

describe('buttons inside a form', () => {
  it('choosing a segment does not submit the form', () => {
    const onChange = vi.fn();
    const onSubmit = inForm(<SegmentedControl label="Equipment" options={OPTIONS} value="barbell" onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: 'Machine' }));
    expect(onChange).toHaveBeenCalledWith('machine');
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('tapping a list row does not submit the form', () => {
    const onClick = vi.fn();
    const onSubmit = inForm(<ListRow onClick={onClick}>Use my current location</ListRow>);
    fireEvent.click(screen.getByRole('button', { name: 'Use my current location' }));
    expect(onClick).toHaveBeenCalledOnce();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('a list row without onClick is not a button', () => {
    render(<ListRow>Just text</ListRow>);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('a switch row toggles through onChange and does not submit', () => {
    const onChange = vi.fn();
    const onSubmit = inForm(<SwitchRow title="I bring my own plates too" checked={false} onChange={onChange} />);
    const sw = screen.getByRole('switch', { name: /I bring my own plates too/ });
    expect(sw.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(sw);
    expect(onChange).toHaveBeenCalledWith(true);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('a checked switch row reports aria-checked and turns off', () => {
    const onChange = vi.fn();
    render(<SwitchRow title="Recognise" checked onChange={onChange} />);
    const sw = screen.getByRole('switch');
    expect(sw.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(sw);
    expect(onChange).toHaveBeenCalledWith(false);
  });
});
