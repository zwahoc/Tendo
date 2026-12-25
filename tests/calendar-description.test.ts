import { describe, expect, it } from 'vitest';
import { calendarDescriptionText } from '../src/renderer/calendar-description';

describe('Calendar description text', () => {
  it('handles incomplete provider fragments, entities and plain comparison text', () => {
    expect(calendarDescriptionText('<p>Meeting &amp; notes<br>Room A')).toBe('Meeting & notes\nRoom A');
    expect(calendarDescriptionText('2 < 3\nBring notes')).toBe('2 < 3\nBring notes');
  });
  it('preserves link destinations as text and excludes active or hidden content', () => {
    expect(calendarDescriptionText('<a href="https://example.test/meeting">Join meeting</a><br>'
      + '<a href="javascript:alert(1)">Notes</a><img src="https://example.test/pixel" onerror="alert(1)">'
      + '<iframe src="https://example.test"></iframe><style>secret</style><p hidden>hidden</p>'))
      .toBe('Join meeting (https://example.test/meeting)\nNotes');
    expect(document.querySelector('img, iframe, style')).toBeNull();
  });
});
