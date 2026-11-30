import { ClockService } from '../../src/common/clock/clock.service';

describe('ClockService', () => {
  it('computes todayLagosIso in Africa/Lagos timezone', () => {
    const clock = new ClockService();
    // 23:30 UTC on Nov 30 is 00:30 WAT (Dec 1) in Africa/Lagos (UTC+1)
    jest.spyOn(clock, 'now').mockReturnValue(new Date('2026-11-30T23:30:00.000Z'));
    expect(clock.todayLagosIso()).toBe('2026-12-01');
  });
});
