import { RecoilRoot } from 'recoil';
import { render } from '@testing-library/react';
import type { TCreditOrderStatus } from 'librechat-data-provider';
import { STATUS_LABELS, STATUS_TONES } from '../labels';
import Status from '../Status';

it.each(Object.keys(STATUS_LABELS) as TCreditOrderStatus[])(
  'tells %s apart by words and an icon, not by color alone',
  (status) => {
    const { container } = render(
      <RecoilRoot>
        <Status status={status} />
      </RecoilRoot>,
    );
    expect(container.firstChild).toHaveClass(STATUS_TONES[status]);
    expect(container.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    expect(container.textContent).not.toBe('');
  },
);
