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
      expect(wrapper.text()).toContain('Learn');
      expect(wrapper.text()).not.toContain('Documentation');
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

      const learnButton = buttons.find(b => b.text().includes('Learn'));
      expect(learnButton).toBeDefined();

      await learnButton!.trigger('click');
      expect(wrapper.emitted('navigate')![1]).toEqual(['learn']);
    });

    it('positions centered 30px sharp 2px active bar accurately across all navigation views', () => {
      const cases = [
        { view: 'home', expectedTop: 'top: 5px', index: 0 },
        { view: 'prompts', expectedTop: 'top: 53px', index: 1 },
        { view: 'learn', expectedTop: 'top: 101px', index: 2 },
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
      expect(tooltips[2]?.text()).toBe('Learn');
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

        const expectedLabels = ['Home', 'Prompts', 'Learn', 'Settings'];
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

    it('fades active indicator smoothly when mounting or navigating from editor', async () => {
      const wrapper = mount(SidebarNavList, {
        props: {
          isCollapsed: false,
          activeView: 'editor',
          isAnyPrerequisiteMissing: false
        },
        global: globalStubs
      });

      const transition = wrapper.findComponent({ name: 'transition' });
      expect(transition.exists()).toBe(true);
      expect(transition.props('name')).toBe('nav-indicator-fade');
      expect(transition.props('appear')).toBe(false);
      expect(
        wrapper.find('[data-testid="sidebar-nav-active-indicator"]').exists()
      ).toBe(false);

      await wrapper.setProps({ activeView: 'prompts' });
      const indicator = wrapper.find(
        '[data-testid="sidebar-nav-active-indicator"]'
      );
      expect(indicator.exists()).toBe(true);
      expect(indicator.classes()).toContain('sidebar-nav-active-indicator');
      expect(indicator.attributes('style')).toContain('top: 53px');

      await wrapper.setProps({ activeView: 'editor' });
      expect(
        wrapper.find('[data-testid="sidebar-nav-active-indicator"]').exists()
      ).toBe(false);
    });
  });

  describe('SidebarWorkspaceCard Component', () => {
    it('shares a fixed h-5 separator/header slot with zero vertical shift between collapsed and expanded states', () => {
      const collapsedWrapper = mount(SidebarWorkspaceCard, {
        props: {
          isCollapsed: true,
          isProcessing: false,
          lastClip: null,
          lastVideo: null,
          isCurrentClipActive: false
        },
        global: globalStubs
      });

      const collapsedRoot = collapsedWrapper.find('.flex.flex-col.shrink-0');
      expect(collapsedRoot.classes()).not.toContain('-mt-[19px]');

      const collapsedHeader = collapsedWrapper.find(
        '[data-testid="workspace-section-header"]'
      );
      expect(collapsedHeader.exists()).toBe(true);
      expect(collapsedHeader.classes()).toContain('h-5');

      const collapsedDivider = collapsedHeader.find(
        '[data-testid="workspace-collapsed-divider"]'
      );
      expect(collapsedDivider.exists()).toBe(true);
      expect(collapsedDivider.classes()).toContain('w-7');
      expect(collapsedDivider.element.parentElement?.className).toContain(
        'opacity-100'
      );

      const collapsedExpandedHeader = collapsedHeader.find(
        '[data-testid="workspace-expanded-header"]'
      );
      expect(collapsedExpandedHeader.exists()).toBe(true);
      expect(collapsedExpandedHeader.classes()).toContain('absolute');
      expect(collapsedExpandedHeader.classes()).toContain('inset-y-0');
      expect(collapsedExpandedHeader.classes()).toContain('-inset-x-3');
      expect(collapsedExpandedHeader.classes()).toContain('opacity-0');
      expect(collapsedExpandedHeader.classes()).toContain(
        'pointer-events-none'
      );
      expect(collapsedExpandedHeader.attributes('aria-hidden')).toBe('true');

      const expandedWrapper = mount(SidebarWorkspaceCard, {
        props: {
          isCollapsed: false,
          isProcessing: false,
          lastClip: null,
          lastVideo: null,
          isCurrentClipActive: false
        },
        global: globalStubs
      });

      const expandedRoot = expandedWrapper.find('.flex.flex-col.shrink-0');
      expect(expandedRoot.classes()).not.toContain('-mt-[19px]');

      const expandedHeader = expandedWrapper.find(
        '[data-testid="workspace-section-header"]'
      );
      expect(expandedHeader.exists()).toBe(true);
      expect(expandedHeader.classes()).toContain('h-5');
      expect(expandedHeader.text()).toContain('Workspace');

      const expandedHeaderBar = expandedHeader.find(
        '[data-testid="workspace-expanded-header"]'
      );
      expect(expandedHeaderBar.exists()).toBe(true);
      expect(expandedHeaderBar.classes()).toContain('absolute');
      expect(expandedHeaderBar.classes()).toContain('inset-y-0');
      expect(expandedHeaderBar.classes()).toContain('-inset-x-3');
      expect(expandedHeaderBar.classes()).toContain('gap-2');
      expect(expandedHeaderBar.classes()).toContain('opacity-100');
      expect(expandedHeaderBar.classes()).toContain(
        'motion-reduce:transition-none'
      );
      expect(expandedHeaderBar.classes()).toContain(
        'motion-reduce:transform-none'
      );
      expect(expandedHeaderBar.attributes('aria-hidden')).toBeUndefined();

      const leadingLine = expandedHeaderBar.find(
        '[data-testid="workspace-header-leading-line"]'
      );
      expect(leadingLine.exists()).toBe(true);
      expect(leadingLine.attributes('aria-hidden')).toBe('true');
      expect(leadingLine.classes()).toContain('w-3.5');
      expect(leadingLine.classes()).toContain('shrink-0');
      expect(leadingLine.classes()).toContain('border-t');
      expect(leadingLine.classes()).toContain('border-white/[0.08]');

      const labelSpan = expandedHeaderBar
        .findAll('span')
        .find(s => s.text() === 'Workspace');
      expect(labelSpan).toBeDefined();
      expect(labelSpan!.classes()).not.toContain('uppercase');

      const trailingLine = expandedHeaderBar.find(
        '[data-testid="workspace-header-trailing-line"]'
      );
      expect(trailingLine.exists()).toBe(true);
      expect(trailingLine.attributes('aria-hidden')).toBe('true');
      expect(trailingLine.classes()).toContain('flex-1');
      expect(trailingLine.classes()).toContain('border-t');
      expect(trailingLine.classes()).toContain('border-white/[0.08]');

      const children = Array.from(expandedHeaderBar.element.children);
      expect(children).toHaveLength(3);
      expect(children[0]).toBe(leadingLine.element);
      expect(children[1]).toBe(labelSpan!.element);
      expect(children[2]).toBe(trailingLine.element);

      const hiddenDivider = expandedHeader.find(
        '[data-testid="workspace-collapsed-divider"]'
      );
      expect(hiddenDivider.element.parentElement?.className).toContain(
        'opacity-0'
      );
    });

    it('renders borderless Active job processing state with unboxed 40x40 spinner when isProcessing is true', () => {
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

      const row = wrapper.find('[data-testid="workspace-processing-row"]');
      expect(row.exists()).toBe(true);
      expect(row.classes()).toContain('bg-transparent');
      expect(row.classes()).toContain('py-1.5');
      expect(row.classes()).toContain('-my-1.5');
      expect(row.classes()).toContain('pr-2.5');
      expect(row.classes()).not.toContain('px-2.5');
      expect(row.classes()).not.toContain('bg-amber-500/5');
      expect(row.classes()).not.toContain('h-[68px]');
      expect(row.classes()).not.toContain('animate-pulse-subtle');

      expect(wrapper.text()).toContain('Active job');
      expect(wrapper.text()).not.toContain('Active Job');
      expect(wrapper.text()).toContain('Processing Sample Video');
      expect(wrapper.text()).toContain('Transcribing speech');

      const statusEl = row
        .findAll('p')
        .find(p => p.text() === 'Transcribing speech');
      expect(statusEl).toBeDefined();
      expect(statusEl!.classes()).toContain('text-white/50');
      expect(statusEl!.classes()).not.toContain('font-mono');
      expect(statusEl!.classes()).not.toContain('uppercase');

      const spinnerIcon = row.find('[name="lucide:loader-2"]');
      expect(spinnerIcon.exists()).toBe(true);
      expect(spinnerIcon.attributes('aria-hidden')).toBe('true');
      expect(spinnerIcon.classes()).toContain('motion-reduce:animate-none');
      const iconBox = spinnerIcon.element.parentElement;
      expect(iconBox?.className).toContain('w-10');
      expect(iconBox?.className).toContain('h-10');
      expect(iconBox?.className).not.toContain('border');
      expect(iconBox?.className).not.toContain('bg-amber-500/10');
    });

    it('renders Last Accessed Clip state as borderless row with stationary 40x40 thumbnail, and emits continue-editing on click', async () => {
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

      expect(wrapper.text()).toContain('Continue editing');
      expect(wrapper.text()).not.toContain('CONTINUE EDITING');
      expect(wrapper.text()).toContain('Breakthrough Discovery');
      expect(wrapper.text()).toContain('Cosmic Documentary');

      const btn = wrapper.find('[data-testid="workspace-clip-button"]');
      expect(btn.exists()).toBe(true);
      expect(btn.attributes('type')).toBe('button');
      expect(btn.classes()).toContain('bg-transparent');
      expect(btn.classes()).toContain('hover:bg-white/[0.04]');
      expect(btn.classes()).toContain('cursor-pointer');
      expect(btn.classes()).toContain('[@media(pointer:coarse)]:min-h-[44px]');
      expect(btn.classes()).toContain('focus-visible:outline-accent-500');
      expect(btn.classes()).toContain('motion-reduce:transition-none');
      expect(btn.classes()).toContain(
        'transition-[background-color,color,padding-left]'
      );
      expect(btn.classes()).toContain('py-1.5');
      expect(btn.classes()).toContain('-my-1.5');
      expect(btn.classes()).toContain('px-2.5');
      expect(btn.classes()).toContain('w-full');
      expect(btn.classes()).toContain('overflow-hidden');
      expect(btn.classes()).not.toContain('border');
      expect(btn.classes()).not.toContain('h-[68px]');
      expect(btn.classes()).not.toContain('p-2');

      const img = wrapper.find('img[alt="Clip Thumbnail"]');
      expect(img.exists()).toBe(true);
      expect(img.attributes('src')).toBe(
        'http://localhost:8000/assets/clips/thumb.jpg'
      );
      expect(img.attributes('width')).toBe('40');
      expect(img.attributes('height')).toBe('40');

      const thumbFrame = img.element.parentElement;
      expect(thumbFrame?.className).toContain('w-10');
      expect(thumbFrame?.className).toContain('h-10');
      expect(thumbFrame?.className).toContain('border-white/[0.08]');
      expect(wrapper.find('[name="lucide:play"]').exists()).toBe(false);

      await btn.trigger('click');
      expect(wrapper.emitted('continue-editing')).toBeTruthy();

      await img.trigger('error');
      expect(wrapper.emitted('thumbnail-error')).toBeTruthy();

      const collapsedWrapper = mount(SidebarWorkspaceCard, {
        props: {
          isCollapsed: true,
          isProcessing: false,
          lastClip: clip,
          lastVideo: video,
          lastClipThumbnail: 'http://localhost:8000/assets/clips/thumb.jpg',
          isCurrentClipActive: false
        },
        global: globalStubs
      });
      const collapsedBtn = collapsedWrapper.find(
        '[data-testid="workspace-clip-button"]'
      );
      expect(collapsedBtn.classes()).toContain('w-10');
      expect(collapsedBtn.classes()).toContain('h-10');
      expect(collapsedBtn.classes()).toContain('p-0');
      expect(collapsedBtn.classes()).toContain('overflow-visible');
      expect(collapsedBtn.classes()).not.toContain('overflow-hidden');
      expect(collapsedBtn.classes()).not.toContain('w-full');
      expect(collapsedBtn.classes()).not.toContain('px-2.5');
      const collapsedThumb = collapsedWrapper.find('img[alt="Clip Thumbnail"]');
      expect(collapsedThumb.element.parentElement?.className).toContain('w-10');
      expect(collapsedThumb.element.parentElement?.className).toContain('h-10');
      expect(collapsedWrapper.find('.-top-1').exists()).toBe(false);
    });

    it('disables clip button, omits active bar indicator, and displays Editing now when clip is active in editor', async () => {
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

      expect(wrapper.text()).toContain('Editing now');
      expect(wrapper.text()).not.toContain('ON EDITING');
      expect(wrapper.html()).not.toContain('indigo');

      const btn = wrapper.find('button[disabled]');
      expect(btn.exists()).toBe(true);
      expect(btn.attributes('aria-current')).toBe('page');
      expect(btn.classes()).toContain('cursor-not-allowed');

      await btn.trigger('click');
      expect(wrapper.emitted('continue-editing')).toBeUndefined();

      expect(
        wrapper.find('[data-testid="workspace-active-indicator"]').exists()
      ).toBe(false);
    });

    it('renders simplified borderless 2-line empty state when no last clip is present', () => {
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

      const row = wrapper.find('[data-testid="workspace-empty-row"]');
      expect(row.exists()).toBe(true);
      expect(row.classes()).toContain('bg-transparent');
      expect(row.classes()).toContain('py-1.5');
      expect(row.classes()).toContain('-my-1.5');
      expect(row.classes()).toContain('pr-2.5');
      expect(row.classes()).not.toContain('px-2.5');
      expect(row.classes()).not.toContain('border-dashed');
      expect(row.classes()).not.toContain('h-[68px]');

      expect(wrapper.text()).not.toContain('Last Accessed Clip');
      expect(wrapper.text()).toContain('No recent clip');
      expect(wrapper.text()).toContain('Open a clip to begin');

      const hintEl = row
        .findAll('p')
        .find(p => p.text() === 'Open a clip to begin');
      expect(hintEl).toBeDefined();
      expect(hintEl!.classes()).toContain('text-white/50');
      expect(hintEl!.classes()).not.toContain('text-white/35');

      const emptyIcon = row.find('[name="lucide:clapperboard"]');
      expect(emptyIcon.exists()).toBe(true);
      expect(emptyIcon.attributes('aria-hidden')).toBe('true');
      const iconBox = emptyIcon.element.parentElement;
      expect(iconBox?.className).toContain('w-10');
      expect(iconBox?.className).toContain('h-10');
      expect(iconBox?.className).not.toContain('border');
    });

    it('renders compact keyboard-accessible collapsed tooltip without duplicate thumbnail and sets aria-label instead of title', () => {
      const clip = { clip_id: '10_30', theme: 'Hover Clip Theme' };
      const video = { title: 'Hover Parent Video' };

      const clipWrapper = mount(SidebarWorkspaceCard, {
        props: {
          isCollapsed: true,
          isProcessing: false,
          lastClip: clip,
          lastVideo: video,
          lastClipThumbnail: 'http://localhost:8000/assets/clips/thumb.jpg',
          isCurrentClipActive: false
        },
        global: globalStubs
      });

      const clipBtn = clipWrapper.find('[data-testid="workspace-clip-button"]');
      expect(clipBtn.classes()).toContain('peer');
      expect(clipBtn.attributes('aria-label')).toBe(
        'Continue editing: Hover Clip Theme, Hover Parent Video'
      );
      expect(clipBtn.attributes('title')).toBeUndefined();

      const tooltip = clipWrapper.find(
        '[data-testid="workspace-collapsed-tooltip"]'
      );
      expect(tooltip.exists()).toBe(true);
      expect(tooltip.attributes('aria-hidden')).toBe('true');
      expect(tooltip.classes()).toContain('bg-[#121216]');
      expect(tooltip.classes()).toContain('border-white/15');
      expect(tooltip.classes()).toContain('rounded-lg');
      expect(tooltip.classes()).toContain('peer-focus-visible:opacity-100');
      expect(tooltip.classes()).toContain('peer-focus-visible:translate-x-0');
      expect(tooltip.classes()).toContain('motion-reduce:transition-none');
      expect(tooltip.classes()).toContain('motion-reduce:transform-none');
      expect(tooltip.classes()).toContain('max-w-[220px]');
      expect(tooltip.classes()).not.toContain('w-64');
      expect(tooltip.find('img').exists()).toBe(false);
      expect(tooltip.text()).toContain('Continue editing');
      expect(tooltip.text()).toContain('Hover Clip Theme');
      expect(tooltip.text()).toContain('Hover Parent Video');
      expect(tooltip.text()).not.toContain('LAST ACCESSED CLIP');

      const expandedWrapper = mount(SidebarWorkspaceCard, {
        props: {
          isCollapsed: false,
          isProcessing: false,
          lastClip: clip,
          lastVideo: video,
          lastClipThumbnail: null,
          isCurrentClipActive: false
        },
        global: globalStubs
      });
      expect(
        expandedWrapper
          .find('[data-testid="workspace-collapsed-tooltip"]')
          .exists()
      ).toBe(false);
      expect(
        expandedWrapper
          .find('[data-testid="workspace-clip-button"]')
          .attributes('aria-label')
      ).toBeUndefined();

      const activeCollapsedWrapper = mount(SidebarWorkspaceCard, {
        props: {
          isCollapsed: true,
          isProcessing: false,
          lastClip: clip,
          lastVideo: video,
          lastClipThumbnail: null,
          isCurrentClipActive: true
        },
        global: globalStubs
      });
      expect(
        activeCollapsedWrapper
          .find('[data-testid="workspace-clip-button"]')
          .attributes('aria-label')
      ).toBe('Editing now: Hover Clip Theme, Hover Parent Video');
      const activeTooltip = activeCollapsedWrapper.find(
        '[data-testid="workspace-collapsed-tooltip"]'
      );
      expect(activeTooltip.text()).toContain('Editing now');
      expect(activeCollapsedWrapper.html()).not.toContain('indigo');

      const processingCollapsedWrapper = mount(SidebarWorkspaceCard, {
        props: {
          isCollapsed: true,
          isProcessing: true,
          processingTitle: 'Processing Video',
          processingStatus: 'Cutting segment',
          isCurrentClipActive: false
        },
        global: globalStubs
      });
      const processingTooltip = processingCollapsedWrapper.find(
        '[data-testid="workspace-collapsed-tooltip"]'
      );
      expect(processingTooltip.text()).toContain('Active job');
      expect(processingTooltip.text()).toContain('Processing Video');
      expect(processingTooltip.text()).toContain('Cutting segment');

      const emptyCollapsedWrapper = mount(SidebarWorkspaceCard, {
        props: {
          isCollapsed: true,
          isProcessing: false,
          lastClip: null,
          lastVideo: null,
          isCurrentClipActive: false
        },
        global: globalStubs
      });
      const emptyTooltip = emptyCollapsedWrapper.find(
        '[data-testid="workspace-collapsed-tooltip"]'
      );
      expect(emptyTooltip.text()).toContain('No recent clip');
      expect(emptyTooltip.text()).toContain('Open a clip to begin');
    });
  });

  describe('SidebarUtilityFooter Component', () => {
    it('renders Saweria, health status, and active installed version in expanded mode', () => {
      const wrapper = mount(SidebarUtilityFooter, {
        props: {
          isCollapsed: false,
          statusColor: 'bg-emerald-500/80',
          statusLabel: 'IDLE'
        },
        global: globalStubs
      });

      expect(wrapper.text()).toContain('Support me on Saweria');
      expect(wrapper.text()).toContain('@gitkyla');
      expect(wrapper.text()).not.toContain('Trakteer');
      expect(wrapper.text()).toContain('IDLE');
      expect(wrapper.text()).toContain(`v${pkg.version}`);
      expect(wrapper.text()).not.toContain('v0.1.0');
      expect(wrapper.find('a[title*="Trakteer"]').exists()).toBe(false);

      const expandedSaweriaLink = wrapper.find(
        '[data-testid="footer-saweria-expanded"]'
      );
      expect(expandedSaweriaLink.exists()).toBe(true);
      expect(expandedSaweriaLink.attributes('href')).toBe(
        'https://saweria.co/gitkyla'
      );
      expect(expandedSaweriaLink.attributes('target')).toBe('_blank');
      expect(expandedSaweriaLink.attributes('rel')).toBe('noopener noreferrer');
      expect(expandedSaweriaLink.attributes('tabindex')).toBe('0');
      expect(expandedSaweriaLink.classes()).toContain('bg-white/[0.03]');
      expect(expandedSaweriaLink.classes()).toContain('border-white/[0.10]');
      expect(expandedSaweriaLink.classes()).toContain(
        'hover:border-accent-500/60'
      );
      expect(expandedSaweriaLink.classes()).toContain(
        'active:border-accent-500/80'
      );
      expect(expandedSaweriaLink.classes()).toContain('active:bg-white/[0.06]');
      expect(expandedSaweriaLink.classes()).toContain(
        'focus-visible:border-accent-500/60'
      );
      expect(expandedSaweriaLink.classes()).toContain('focus-visible:outline');
      expect(expandedSaweriaLink.classes()).not.toContain(
        'hover:bg-accent-500/[0.12]'
      );
      expect(expandedSaweriaLink.classes()).not.toContain(
        'active:bg-accent-500/20'
      );
      expect(expandedSaweriaLink.classes()).not.toContain('hover:scale-[1.02]');
      expect(expandedSaweriaLink.html()).not.toContain(
        'group-hover:text-accent-500'
      );
      expect(wrapper.html()).not.toContain('#FAAE2B');

      const expandedLayer = wrapper.find(
        '[data-testid="footer-expanded-layer"]'
      );
      expect(expandedLayer.exists()).toBe(true);
      expect(expandedLayer.classes()).toContain('absolute');
      expect(expandedLayer.classes()).toContain('inset-0');
      expect(expandedLayer.classes()).toContain('p-3');
      expect(expandedLayer.classes()).toContain(
        'transition-[opacity,visibility]'
      );
      expect(expandedLayer.classes()).toContain('visible');
      expect(expandedLayer.classes()).toContain('opacity-100');
      expect(expandedLayer.classes()).toContain('overflow-visible');
      expect(expandedLayer.classes()).not.toContain('overflow-hidden');
      expect(expandedLayer.classes()).not.toContain('transition-all');
      expect(expandedLayer.classes()).not.toContain('duration-80');
      expect(expandedLayer.classes()).not.toContain('max-w-0');
      expect(expandedLayer.classes()).not.toContain('max-h-0');
      expect(expandedLayer.classes()).not.toContain('max-w-full');
      expect(expandedLayer.classes()).not.toContain('max-h-32');

      const collapsedLayer = wrapper.find(
        '[data-testid="footer-collapsed-layer"]'
      );
      expect(collapsedLayer.exists()).toBe(true);
      expect(collapsedLayer.classes()).toContain('absolute');
      expect(collapsedLayer.classes()).toContain('inset-y-0');
      expect(collapsedLayer.classes()).toContain('left-3');
      expect(collapsedLayer.classes()).toContain('w-10');
      expect(collapsedLayer.classes()).toContain('pt-1');
      expect(collapsedLayer.classes()).toContain(
        'transition-[opacity,visibility]'
      );
      expect(collapsedLayer.classes()).toContain('invisible');
      expect(collapsedLayer.classes()).toContain('opacity-0');
      expect(collapsedLayer.classes()).toContain('duration-75');
      expect(collapsedLayer.classes()).not.toContain('duration-80');

      const collapsedSaweriaLink = wrapper.find(
        '[data-testid="footer-saweria-collapsed"]'
      );
      expect(collapsedSaweriaLink.exists()).toBe(true);
      expect(collapsedSaweriaLink.attributes('tabindex')).toBe('-1');

      const statusVersionRow = wrapper.find(
        '[data-testid="footer-status-version-row"]'
      );
      expect(statusVersionRow.exists()).toBe(true);
      expect(statusVersionRow.classes()).toContain('whitespace-nowrap');
      expect(statusVersionRow.classes()).toContain('mb-1');
      expect(statusVersionRow.classes()).not.toContain('border-t');
      expect(statusVersionRow.classes()).not.toContain('pt-2');
      expect(statusVersionRow.html()).toContain('leading-[14px]');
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

    it('renders vertical 40px rail icon stack with right-flyout tooltips in collapsed mode', () => {
      const wrapper = mount(SidebarUtilityFooter, {
        props: {
          isCollapsed: true,
          statusColor: 'bg-accent-500 shadow-[0_0_8px_#ffd700]',
          statusLabel: 'READY'
        },
        global: globalStubs
      });

      const collapsedSaweriaLink = wrapper.find(
        '[data-testid="footer-saweria-collapsed"]'
      );
      expect(collapsedSaweriaLink.exists()).toBe(true);
      expect(collapsedSaweriaLink.attributes('href')).toBe(
        'https://saweria.co/gitkyla'
      );
      expect(collapsedSaweriaLink.attributes('aria-label')).toBe(
        'Support @gitkyla on Saweria'
      );
      expect(collapsedSaweriaLink.attributes('tabindex')).toBe('0');
      expect(collapsedSaweriaLink.classes()).toContain('w-10');
      expect(collapsedSaweriaLink.classes()).toContain('h-10');
      expect(collapsedSaweriaLink.classes()).toContain('border');
      expect(collapsedSaweriaLink.classes()).toContain('border-transparent');
      expect(collapsedSaweriaLink.classes()).toContain(
        'hover:border-accent-500/60'
      );
      expect(collapsedSaweriaLink.classes()).toContain(
        'active:border-accent-500/80'
      );
      expect(collapsedSaweriaLink.classes()).toContain(
        'active:bg-white/[0.06]'
      );
      expect(collapsedSaweriaLink.classes()).not.toContain(
        'hover:bg-accent-500/[0.12]'
      );
      expect(collapsedSaweriaLink.classes()).not.toContain(
        'active:bg-accent-500/20'
      );

      expect(wrapper.find('a[title*="Trakteer"]').exists()).toBe(false);
      expect(wrapper.text()).not.toContain('Trakteer');
      expect(wrapper.html()).not.toContain('#FAAE2B');

      const expandedSaweriaLink = wrapper.find(
        '[data-testid="footer-saweria-expanded"]'
      );
      expect(expandedSaweriaLink.attributes('tabindex')).toBe('-1');

      const expandedLayer = wrapper.find(
        '[data-testid="footer-expanded-layer"]'
      );
      expect(expandedLayer.classes()).toContain('absolute');
      expect(expandedLayer.classes()).toContain('inset-0');
      expect(expandedLayer.classes()).toContain('p-3');
      expect(expandedLayer.classes()).toContain('overflow-hidden');
      expect(expandedLayer.classes()).not.toContain('duration-80');

      const saweriaTooltip = wrapper.find(
        '[data-testid="footer-collapsed-saweria-tooltip"]'
      );
      expect(saweriaTooltip.exists()).toBe(true);
      expect(saweriaTooltip.attributes('aria-hidden')).toBe('true');
      expect(saweriaTooltip.classes()).toContain('left-full');
      expect(saweriaTooltip.classes()).toContain('border-accent-500/30');
      expect(saweriaTooltip.classes()).toContain(
        'peer-focus-visible:opacity-100'
      );
      expect(saweriaTooltip.find('.bg-accent-500').exists()).toBe(true);
      expect(saweriaTooltip.text()).toContain('Saweria (@gitkyla)');

      const statusTrigger = wrapper.find(
        '[data-testid="footer-collapsed-status-trigger"]'
      );
      expect(statusTrigger.exists()).toBe(true);
      expect(statusTrigger.attributes('role')).toBe('status');
      expect(statusTrigger.attributes('tabindex')).toBe('0');

      const statusTooltip = wrapper.find(
        '[data-testid="footer-collapsed-status-tooltip"]'
      );
      expect(statusTooltip.exists()).toBe(true);
      expect(statusTooltip.attributes('aria-hidden')).toBe('true');
      expect(statusTooltip.classes()).toContain('left-full');
      expect(statusTooltip.classes()).toContain(
        'peer-focus-visible:opacity-100'
      );
      expect(statusTooltip.classes()).not.toContain('bottom-full');
      expect(statusTooltip.classes()).not.toContain('-translate-x-1/2');
      expect(statusTooltip.text()).toContain('READY');

      const collapsedLayer = wrapper.find(
        '[data-testid="footer-collapsed-layer"]'
      );
      expect(collapsedLayer.exists()).toBe(true);
      expect(collapsedLayer.classes()).toContain('absolute');
      expect(collapsedLayer.classes()).toContain('inset-y-0');
      expect(collapsedLayer.classes()).toContain('left-3');
      expect(collapsedLayer.classes()).toContain('w-10');
      expect(collapsedLayer.classes()).toContain(
        'transition-[opacity,visibility]'
      );
      expect(collapsedLayer.classes()).not.toContain('duration-80');
      expect(collapsedLayer.find('.border-t').exists()).toBe(false);
    });

    it('keeps both footer layers pinned out of document flow when collapsing from expanded state', async () => {
      const wrapper = mount(SidebarUtilityFooter, {
        props: {
          isCollapsed: false,
          statusColor: 'bg-emerald-500/80',
          statusLabel: 'IDLE'
        },
        global: globalStubs
      });

      await wrapper.setProps({ isCollapsed: true });

      const collapsedLayer = wrapper.find(
        '[data-testid="footer-collapsed-layer"]'
      );
      expect(collapsedLayer.classes()).toContain('absolute');
      expect(collapsedLayer.classes()).toContain('inset-y-0');
      expect(collapsedLayer.classes()).toContain('left-3');
      expect(collapsedLayer.classes()).toContain('w-10');
      expect(collapsedLayer.classes()).toContain('opacity-100');
      expect(collapsedLayer.classes()).toContain('visible');
      expect(collapsedLayer.classes()).toContain('duration-150');
      expect(collapsedLayer.classes()).toContain('delay-100');
      expect(collapsedLayer.classes()).toContain('pointer-events-auto');
      expect(collapsedLayer.classes()).not.toContain('duration-80');

      const expandedLayer = wrapper.find(
        '[data-testid="footer-expanded-layer"]'
      );
      expect(expandedLayer.classes()).toContain('absolute');
      expect(expandedLayer.classes()).toContain('inset-0');
      expect(expandedLayer.classes()).toContain('p-3');
      expect(expandedLayer.classes()).toContain('opacity-0');
      expect(expandedLayer.classes()).toContain('invisible');
      expect(expandedLayer.classes()).toContain('duration-75');
      expect(expandedLayer.classes()).toContain('pointer-events-none');
      expect(expandedLayer.classes()).toContain('overflow-hidden');
      expect(expandedLayer.classes()).not.toContain('max-h-0');
      expect(expandedLayer.classes()).not.toContain('max-w-0');
      expect(expandedLayer.classes()).not.toContain('duration-80');
    });
  });
});
