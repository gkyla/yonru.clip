import { describe, it, expect } from 'vitest';
import { mount } from '@vue/test-utils';
import learn from '../../app/pages/learn.vue';

describe('Learn Page', () => {
  it('renders successfully with HomeLearn', () => {
    const wrapper = mount(learn, {
      global: {
        stubs: {
          NuxtLayout: {
            template: '<div><slot /></div>'
          },
          HomeLearn: true
        }
      }
    });
    expect(wrapper.exists()).toBe(true);
    expect(wrapper.find('home-learn-stub').exists()).toBe(true);
  });
});
