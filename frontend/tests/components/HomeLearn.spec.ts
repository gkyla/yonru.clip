import { describe, it, expect } from 'vitest';
import { mount } from '@vue/test-utils';
import HomeLearn from '../../app/components/HomeLearn.vue';

describe('HomeLearn Component', () => {
  const mountLearn = () =>
    mount(HomeLearn, {
      global: {
        stubs: {
          Icon: true,
          NuxtIcon: true
        }
      }
    });

  it('renders the Learn page header matching /prompts and /settings shell alignment', () => {
    const wrapper = mountLearn();
    const root = wrapper.find('div');

    expect(root.classes()).toContain('max-w-5xl');
    expect(root.classes()).toContain('mt-6');
    expect(root.classes()).toContain('mb-10');
    expect(root.classes()).toContain('gap-5');

    const header = wrapper.find('header');
    expect(header.exists()).toBe(true);
    expect(header.classes()).toContain('min-w-0');
    expect(header.classes()).toContain('mb-3');

    const heading = header.find('h1');
    expect(heading.exists()).toBe(true);
    expect(heading.text()).toBe('Learn');
    expect(heading.classes()).toContain('text-2xl');
    expect(heading.classes()).toContain('font-bold');
    expect(heading.classes()).toContain('tracking-tight');
    expect(heading.classes()).toContain('text-white');
    expect(heading.classes()).toContain('mb-0.5');

    const subtitle = header.find('p');
    expect(subtitle.exists()).toBe(true);
    expect(subtitle.text()).toBe(
      'Tutorials and walkthroughs to get the most out of Yonru Clip.'
    );
    expect(subtitle.classes()).toContain('text-slate-400');
    expect(subtitle.classes()).toContain('text-xs');
    expect(subtitle.classes()).toContain('leading-relaxed');
  });

  it('renders an honest Coming soon placeholder panel without legacy Getting Started copy', () => {
    const wrapper = mountLearn();

    const section = wrapper.find(
      'section[aria-labelledby="learn-coming-soon-heading"]'
    );
    expect(section.exists()).toBe(true);
    expect(section.classes()).toContain('bg-surface-panel');
    expect(section.classes()).toContain('border');
    expect(section.classes()).toContain('border-surface-border');
    expect(section.classes()).not.toContain('rounded-xl');
    expect(section.classes()).not.toContain('shadow-xl');

    const sectionHeading = section.find('h2#learn-coming-soon-heading');
    expect(sectionHeading.exists()).toBe(true);
    expect(sectionHeading.text()).toBe('Coming soon');

    expect(section.text()).toContain(
      'Playable video tutorials covering hook discovery, subtitle styling, and multi-track editing are on the way.'
    );

    const decorativeIcon = section.find('[name="lucide:circle-play"]');
    expect(decorativeIcon.exists()).toBe(true);
    expect(decorativeIcon.attributes('aria-hidden')).toBe('true');

    expect(wrapper.text()).not.toContain('Documentation');
    expect(wrapper.text()).not.toContain('Getting Started');
  });
});
