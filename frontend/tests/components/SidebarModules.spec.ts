import { describe, it, expect } from 'vitest';
import { mount } from '@vue/test-utils';
import SidebarNavList from '~/components/sidebar/SidebarNavList.vue';
import SidebarWorkspaceCard from '~/components/sidebar/SidebarWorkspaceCard.vue';
import SidebarUtilityFooter from '~/components/sidebar/SidebarUtilityFooter.vue';
import pkg from '../../package.json';

const globalStubs = {
  stubs: {
    Icon: true,
    NuxtIcon: true
  }
};

describe('Sidebar Sub-Modules Isolated Unit Tests', () => {
  describe('SidebarNavList Component', () => {
    it('renders all four main navigation buttons in expanded mode', () => {
      const wrapper = mount(SidebarNavList, {
        props: {
          isCollapsed: false,
          activeView: 'home',
          isAnyPrerequisiteMissing: false
        },
        global: globalStubs
      });

      expect(wrapper.text()).not.toContain('Main Navigation');
      expect(wrapper.text()).toContain('Home');
      expect(wrapper.text()).toContain('Prompts');
      expect(wrapper.text()).toContain('Documentation');
      expect(wrapper.text()).toContain('Settings');
    });

    it('emits navigate event with correct item ID when clicked', async () => {
      const wrapper = mount(SidebarNavList, {
        props: {
          isCollapsed: false,
          activeView: 'home',
          isAnyPrerequisiteMissing: false
        },
        global: globalStubs
      });

      const buttons = wrapper.findAll('button');
      const promptsButton = buttons.find(b => b.text().includes('Prompts'));
      expect(promptsButton).toBeDefined();

      await promptsButton!.trigger('click');
      expect(wrapper.emitted('navigate')).toBeTruthy();
      expect(wrapper.emitted('navigate')![0]).toEqual(['prompts']);
    });

    it('positions centered 30px sharp 2px active bar accurately across all navigation views', () => {
      const cases = [
        { view: 'home', expectedTop: 'top: 5px', index: 0 },
        { view: 'prompts', expectedTop: 'top: 53px', index: 1 },
        { view: 'docs', expectedTop: 'top: 101px', index: 2 },
        { view: 'settings', expectedTop: 'top: 149px', index: 3 }
      ];

      for (const item of cases) {
        const wrapper = mount(SidebarNavList, {
          props: {
            isCollapsed: false,
            activeView: item.view,
            isAnyPrerequisiteMissing: false
          },
          global: globalStubs
        });

        const indicator = wrapper.find(
          '[data-testid="sidebar-nav-active-indicator"]'
        );
        expect(indicator.exists()).toBe(true);
        expect(indicator.attributes('aria-hidden')).toBe('true');
        expect(indicator.classes()).toContain('sidebar-nav-active-indicator');
        expect(indicator.classes()).toContain('absolute');
        expect(indicator.classes()).toContain('-left-3');
        expect(indicator.classes()).toContain('w-0.5');
        expect(indicator.classes()).toContain('bg-accent-500');
        expect(indicator.classes()).toContain('motion-reduce:transition-none');
        expect(indicator.classes()).not.toContain('w-1');
        expect(indicator.classes()).not.toContain('rounded-r-full');
        expect(indicator.classes()).not.toContain(
          'shadow-[0_0_8px_rgba(255,215,0,0.6)]'
        );

        const style = indicator.attributes('style') || '';
        expect(style).toContain(item.expectedTop);
        expect(style).toContain('height: 30px');
        expect(style).toContain(`--nav-active-index: ${item.index}`);
      }

      for (const otherView of ['changelog', 'editor']) {
        const wrapper = mount(SidebarNavList, {
          props: {
            isCollapsed: false,
            activeView: otherView,
            isAnyPrerequisiteMissing: false
          },
          global: globalStubs
        });
        expect(
          wrapper.find('[data-testid="sidebar-nav-active-indicator"]').exists()
        ).toBe(false);
      }
    });

    it('shows prerequisite warning dot on settings button when prerequisite is missing', () => {
      const wrapper = mount(SidebarNavList, {
        props: {
          isCollapsed: false,
          activeView: 'home',
          isAnyPrerequisiteMissing: true
        },
        global: globalStubs
      });

      const pulseDot = wrapper.find('.bg-amber-500.animate-pulse-amber');
      expect(pulseDot.exists()).toBe(true);
    });

    it('renders flyout tooltips in collapsed mode', () => {
      const wrapper = mount(SidebarNavList, {
        props: {
          isCollapsed: true,
          activeView: 'home',
          isAnyPrerequisiteMissing: false
        },
        global: globalStubs
      });

      const tooltips = wrapper.findAll('.absolute.left-full');
      expect(tooltips.length).toBe(4);
      expect(tooltips[0]?.text()).toBe('Home');
      expect(tooltips[1]?.text()).toBe('Prompts');
      expect(tooltips[2]?.text()).toBe('Documentation');
      expect(tooltips[3]?.text()).toBe('Settings');
    });

    it('omits the Main Navigation header and top offsets in both collapsed and expanded modes for zero-shift alignment', () => {
      const collapsedWrapper = mount(SidebarNavList, {
        props: {
          isCollapsed: true,
          activeView: 'home',
          isAnyPrerequisiteMissing: false
        },
        global: globalStubs
      });
      const collapsedRoot = collapsedWrapper.find('.flex.flex-col.shrink-0');
      expect(collapsedRoot.classes()).not.toContain('-mt-[19px]');
      expect(collapsedWrapper.text()).not.toContain('Main Navigation');
      expect(
        collapsedRoot.find('.flex.flex-col.gap-2').classes()
      ).not.toContain('mt-0.5');

      const expandedWrapper = mount(SidebarNavList, {
        props: {
          isCollapsed: false,
          activeView: 'home',
          isAnyPrerequisiteMissing: false
        },
        global: globalStubs
      });
      const expandedRoot = expandedWrapper.find('.flex.flex-col.shrink-0');
      expect(expandedRoot.classes()).not.toContain('-mt-[19px]');
      expect(expandedWrapper.text()).not.toContain('Main Navigation');
      expect(expandedRoot.find('.flex.flex-col.gap-2').classes()).not.toContain(
        'mt-0.5'
      );
    });

    it('uses transparent active styling, semantic weight, and keyboard accessibility in both collapsed and expanded modes', () => {
      for (const isCollapsed of [true, false]) {
        const wrapper = mount(SidebarNavList, {
          props: {
            isCollapsed,
            activeView: 'home',
            isAnyPrerequisiteMissing: false
          },
          global: globalStubs
        });

        const buttons = wrapper.findAll('button');
        expect(buttons).toHaveLength(4);

        const activeBtn = buttons.find(b => b.text().includes('Home'));
        expect(activeBtn).toBeDefined();
        expect(activeBtn!.attributes('aria-current')).toBe('page');
        expect(activeBtn!.classes()).toContain('bg-transparent');
        expect(activeBtn!.classes()).toContain('text-white');
        expect(activeBtn!.classes()).toContain('font-semibold');
        expect(activeBtn!.classes()).not.toContain('bg-white/[0.06]');
        expect(activeBtn!.classes()).not.toContain('hover:bg-white/[0.04]');

        const activeLabelSpan = activeBtn!.find('span.text-sm');
        expect(activeLabelSpan.exists()).toBe(true);
        expect(activeLabelSpan.classes()).not.toContain('font-medium');

        const inactiveBtns = buttons.filter(b => !b.text().includes('Home'));
        expect(inactiveBtns).toHaveLength(3);
        for (const btn of inactiveBtns) {
          expect(btn.attributes('aria-current')).toBeUndefined();
          expect(btn.classes()).toContain('text-white/70');
          expect(btn.classes()).toContain('font-medium');
          expect(btn.classes()).toContain('hover:text-white');
          expect(btn.classes()).toContain('hover:bg-white/[0.04]');
        }

        const expectedLabels = ['Home', 'Prompts', 'Documentation', 'Settings'];
        buttons.forEach((btn, idx) => {
          expect(btn.attributes('type')).toBe('button');
          expect(btn.classes()).toContain('peer');
          expect(btn.classes()).toContain(
            '[@media(pointer:coarse)]:min-h-[44px]'
          );
          expect(btn.classes()).toContain('motion-reduce:transition-none');
          expect(btn.classes()).toContain('focus-visible:outline');
          expect(btn.classes()).toContain('focus-visible:outline-accent-500');
          if (isCollapsed) {
            expect(btn.attributes('aria-label')).toBe(expectedLabels[idx]);
          } else {
            expect(btn.attributes('aria-label')).toBeUndefined();
          }
        });

        if (isCollapsed) {
          const tooltips = wrapper.findAll('.absolute.left-full');
          expect(tooltips).toHaveLength(4);
          for (const tooltip of tooltips) {
            expect(tooltip.classes()).toContain(
              'peer-focus-visible:opacity-100'
            );
            expect(tooltip.classes()).toContain(
              'motion-reduce:transition-none'
            );
            expect(tooltip.classes()).toContain('motion-reduce:transform-none');
          }
        }
      }
    });
  });

  describe('SidebarWorkspaceCard Component', () => {
    it('renders Active Job processing state when isProcessing is true', () => {
      const wrapper = mount(SidebarWorkspaceCard, {
        props: {
          isCollapsed: false,
          isProcessing: true,
          processingTitle: 'Processing Sample Video',
          processingStatus: 'Transcribing speech',
          isCurrentClipActive: false
        },
        global: globalStubs
      });

      expect(wrapper.text()).toContain('Active Job');
      expect(wrapper.text()).toContain('Processing Sample Video');
      expect(wrapper.text()).toContain('Transcribing speech');
    });

    it('renders Last Accessed Clip state with theme and video title, and emits continue-editing on click', async () => {
      const clip = { clip_id: '0_45', theme: 'Breakthrough Discovery' };
      const video = { title: 'Cosmic Documentary' };

      const wrapper = mount(SidebarWorkspaceCard, {
        props: {
          isCollapsed: false,
          isProcessing: false,
          lastClip: clip,
          lastVideo: video,
          lastClipThumbnail: 'http://localhost:8000/assets/clips/thumb.jpg',
          isCurrentClipActive: false
        },
        global: globalStubs
      });

      expect(wrapper.text()).toContain('CONTINUE EDITING');
      expect(wrapper.text()).toContain('Breakthrough Discovery');
      expect(wrapper.text()).toContain('Cosmic Documentary');

      const img = wrapper.find('img[alt="Clip Thumbnail"]');
      expect(img.exists()).toBe(true);
      expect(img.attributes('src')).toBe(
        'http://localhost:8000/assets/clips/thumb.jpg'
      );

      const btn = wrapper.find('button');
      await btn.trigger('click');
      expect(wrapper.emitted('continue-editing')).toBeTruthy();

      await img.trigger('error');
      expect(wrapper.emitted('thumbnail-error')).toBeTruthy();
    });

    it('disables continue editing button and displays ON EDITING when clip is currently active in editor', () => {
      const clip = { clip_id: '0_45', theme: 'Breakthrough Discovery' };
      const video = { title: 'Cosmic Documentary' };

      const wrapper = mount(SidebarWorkspaceCard, {
        props: {
          isCollapsed: false,
          isProcessing: false,
          lastClip: clip,
          lastVideo: video,
          lastClipThumbnail: null,
          isCurrentClipActive: true
        },
        global: globalStubs
      });

      expect(wrapper.text()).toContain('ON EDITING');
      const btn = wrapper.find('button[disabled]');
      expect(btn.exists()).toBe(true);
    });

    it('renders canonical empty state when no last clip is present', () => {
      const wrapper = mount(SidebarWorkspaceCard, {
        props: {
          isCollapsed: false,
          isProcessing: false,
          lastClip: null,
          lastVideo: null,
          isCurrentClipActive: false
        },
        global: globalStubs
      });

      expect(wrapper.text()).toContain('Last Accessed Clip');
      expect(wrapper.text()).toContain('No recent clip');
      expect(wrapper.text()).toContain('Open a clip to begin');
    });

    it('renders collapsed hover drawer with last clip info when isCollapsed is true', () => {
      const clip = { clip_id: '10_30', theme: 'Hover Clip Theme' };
      const video = { title: 'Hover Parent Video' };

      const wrapper = mount(SidebarWorkspaceCard, {
        props: {
          isCollapsed: true,
          isProcessing: false,
          lastClip: clip,
          lastVideo: video,
          lastClipThumbnail: null,
          isCurrentClipActive: false
        },
        global: globalStubs
      });

      const drawer = wrapper.find('.absolute.left-full');
      expect(drawer.exists()).toBe(true);
      expect(drawer.text()).toContain('LAST ACCESSED CLIP');
      expect(drawer.text()).toContain('Hover Clip Theme');
      expect(drawer.text()).toContain('Hover Parent Video');
    });
  });

  describe('SidebarUtilityFooter Component', () => {
    it('renders Saweria, Trakteer, health status, and active installed version in expanded mode', () => {
      const wrapper = mount(SidebarUtilityFooter, {
        props: {
          isCollapsed: false,
          statusColor: 'bg-emerald-500/80',
          statusLabel: 'IDLE'
        },
        global: globalStubs
      });

      expect(wrapper.text()).toContain('Support on');
      expect(wrapper.text()).toContain('@gitkyla');
      expect(wrapper.text()).toContain('Saweria');
      expect(wrapper.text()).toContain('Trakteer');
      expect(wrapper.text()).toContain('IDLE');
      expect(wrapper.text()).toContain(`v${pkg.version}`);
      expect(wrapper.text()).not.toContain('v0.1.0');

      const saweriaLink = wrapper.find('a[title*="Saweria"]');
      expect(saweriaLink.attributes('href')).toBe('https://saweria.co/gitkyla');

      const trakteerLink = wrapper.find('a[title*="Trakteer"]');
      expect(trakteerLink.attributes('href')).toBe(
        'https://trakteer.id/gitkyla'
      );
    });

    it('renders custom version prop and update indicator when an update is available', () => {
      const wrapper = mount(SidebarUtilityFooter, {
        props: {
          isCollapsed: false,
          statusColor: 'bg-emerald-500/80',
          statusLabel: 'IDLE',
          version: '0.3.0',
          hasAvailableUpdate: true,
          latestAvailableVersion: '0.4.0'
        },
        global: globalStubs
      });

      expect(wrapper.text()).toContain('v0.3.0');
      const indicator = wrapper.find('[data-testid="footer-update-indicator"]');
      expect(indicator.exists()).toBe(true);
      expect(indicator.attributes('title')).toContain('v0.4.0');
    });

    it('renders vertical icon stack with tooltips in collapsed mode', () => {
      const wrapper = mount(SidebarUtilityFooter, {
        props: {
          isCollapsed: true,
          statusColor: 'bg-accent-500 shadow-[0_0_8px_#ffd700]',
          statusLabel: 'READY'
        },
        global: globalStubs
      });

      expect(wrapper.find('a[title*="Saweria"]').exists()).toBe(true);
      expect(wrapper.find('a[title*="Trakteer"]').exists()).toBe(true);
      expect(wrapper.text()).toContain('Saweria (@gitkyla)');
      expect(wrapper.text()).toContain('Trakteer (@gitkyla)');
      expect(wrapper.text()).toContain('READY');
    });
  });
});
