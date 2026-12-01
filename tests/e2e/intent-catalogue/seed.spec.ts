import { openAs, test } from '../intent-box/intent-box';

/**
 * Seed for the Playwright planner and generator on BCPLA-101 (signposts, view
 * links and Wrong?). The intent box is on for Puls Träning, Sara Lind is a
 * member with an active subscription, and the deterministic fake intent engine
 * is scripted for every text the scenarios type. The front desk is on the
 * overview; switch persona with the header's persona switcher.
 */
test.describe('Seed', () => {
  test('seed', async ({ page, context, intentBox: arrange }) => {
    arrange.flag('Puls Träning', true);
    arrange.member({ name: 'Sara Lind' });
    await arrange.fake({
      answers: [
        { text: 'book erik on spinning tomorrow', decide: { on_topic: 0.95, intent: { 'Book a class': 0.8 } } },
        { text: 'säg upp sara linds medlemskap', decide: { on_topic: 0.95, intent: { 'Give notice on a subscription': 0.8 } } },
        { text: 'vilka har inte betalat', decide: { on_topic: 0.95, intent: { 'Who has not paid': 0.8 } } },
        { text: 'visa betalningar', decide: { on_topic: 0.95, intent: { 'Something else': 0.8 }, view: { Payments: 0.8 } } },
        { text: 'uppsägningstid 60 dagar', decide: { on_topic: 0.95, intent: { 'Change a setting': 0.8 }, view: { Settings: 0.8 } } },
        { text: 'flytta alla pass till nästa vecka', decide: { on_topic: 0.95, intent: { 'Something else': 0.8 }, view: { 'No page': 0.8 } } },
        { text: 'freeze sara lind 2 months injury', decide: { on_topic: 0.95, intent: { 'Freeze a subscription': 0.8 }, view: { Members: 0.8 } } },
      ],
    });
    await openAs(page, context, 'front_desk', 'Puls Träning');
  });
});
