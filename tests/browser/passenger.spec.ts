import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import station from '../../data/riverside.json' with { type: 'json' };
import { demoLive } from '../../src/live';

test.beforeEach(async({page})=>{
  page.on('pageerror',error=>{throw error;});
  await page.route('**/api/stations',request=>request.fulfill({json:[]}));
});

test('plans the same route in list view and reroutes during a lift outage',async({page})=>{
  await page.goto('/planner?station=riverside-demo');
  await page.getByRole('button',{name:'List',exact:true}).click();
  await expect(page.getByText('Take West lift to', {exact:false})).toBeVisible();
  await page.getByRole('button',{name:'Simulate west lift outage'}).click();
  await expect(page.getByText('Take East lift to', {exact:false})).toBeVisible();
  await expect(page.locator('#announce')).toHaveText('Station information changed. Your route has been updated.');
});
test('reflows at 320 px and provides keyboard and reduced-motion controls',async({page})=>{
  await page.setViewportSize({width:320,height:720});
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.goto('/planner?station=riverside-demo');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link',{name:'Skip to route planner'})).toBeFocused();
  await page.getByRole('button',{name:'Accessibility',exact:false}).click();
  await expect(page.getByRole('checkbox',{name:'Reduce motion'})).toBeChecked();
  await page.keyboard.press('Escape');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await page.getByRole('button',{name:'List',exact:true}).click();
  const scan=await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21aa']).analyze();
  expect(scan.violations).toEqual([]);
});
test('falls back to 2D when WebGL is unavailable',async({page})=>{
  await page.addInitScript(()=>{
    const original=HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext=function(type:string,...args:unknown[]){
      return type.startsWith('webgl')?null:Reflect.apply(original,this,[type,...args]);
    } as typeof original;
  });
  await page.goto('/planner?station=riverside-demo');
  await expect(page.getByRole('button',{name:'2D',exact:true})).toHaveAttribute('aria-pressed','true');
  await expect(page.getByRole('button',{name:'3D',exact:true})).toBeDisabled();
  await expect(page.getByRole('button',{name:'Find route'})).toBeVisible();
});

test('follows a confirmed platform change and clears a cancelled journey',async({page})=>{
  await page.clock.install();
  const simulated=demoLive();
  await page.route('**/api/stations/test-station',request=>request.fulfill({json:{...station,id:'test-station',demonstration:false,crs:'TST'}}));
  let platform='1',cancelled=false;
  await page.route('**/api/stations/test-station/live',request=>request.fulfill({
    json:{...simulated,mode:'live',departures:[{...simulated.departures[0],platform,cancelled}]}
  }));
  await page.goto('/planner?station=test-station');
  await page.getByRole('region',{name:'Lift status and departures'}).getByRole('button',{name:'Route to train'}).click();
  await expect(page.getByLabel('Destination',{exact:true})).toHaveValue('p1');
  platform='2';
  await page.clock.fastForward(31_000);
  await expect(page.getByLabel('Destination',{exact:true})).toHaveValue('p2');
  await expect(page.locator('#route-notice')).toContainText('Platform changed to Platform 2.');
  cancelled=true;
  await page.clock.fastForward(31_000);
  await expect(page.locator('#route-notice')).toHaveText('The selected service was cancelled.');
  await expect(page.getByRole('region',{name:'Route details'})).toContainText('Choose a starting point');
});

test('renders a 3D station and presents a non-modal nearby shop preview',async({page},info)=>{
  await page.setViewportSize({width:1440,height:1000});
  await page.goto('/planner?station=riverside-demo');
  await expect(page.locator('#scene canvas')).toBeVisible();
  await page.screenshot({path:info.outputPath('station-map.png')});
  await page.getByLabel('Destination',{exact:true}).selectOption('coffee');
  await page.getByRole('button',{name:'Find route'}).click();
  await page.getByRole('button',{name:'Play route preview'}).click();
  await expect(page.getByRole('button',{name:'Nearby · Platform Coffee'})).toBeVisible({timeout:12_000});
  await expect(page.getByRole('button',{name:'Play route preview'})).toBeFocused();
  await page.getByRole('button',{name:'Nearby · Platform Coffee'}).click();
  await expect(page.getByRole('region',{name:'Destination information'})).toContainText('Food & drink');
});

test('rolls through the King’s Cross preview and inspects a mezzanine connection',async({page})=>{
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.goto('/planner');
  await expect(page.getByRole('heading',{name:'London King’s Cross'})).toBeVisible();
  await page.getByLabel('Starting point').selectOption('boulevard');
  await page.getByRole('button',{name:'Explore with the ball'}).click();
  const movement=page.getByRole('region',{name:'Ball movement'});
  await movement.getByRole('button',{name:'North concourse aisle',exact:true}).click();
  await movement.getByRole('button',{name:'King’s Boulevard approach',exact:true}).click();
  await movement.getByRole('button',{name:'Northern mezzanine escalator',exact:true}).click();
  const nearby=page.getByRole('region',{name:'Nearby location'});
  await expect(nearby).toContainText('Live availability unknown.');
  await nearby.getByRole('button',{name:'Up to Mezzanine',exact:true}).click();
  await expect(movement).toContainText('Northern mezzanine escalator landing · Mezzanine');
  await expect(nearby.getByRole('button',{name:'Down to Ground level',exact:true})).toHaveCount(0);
  await movement.getByRole('button',{name:'Stop exploring'}).click();
  await expect(nearby).toBeHidden();
});

test('shows simulated lift availability and prevents boarding a failed lift',async({page})=>{
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.goto('/planner?station=riverside-demo');
  await page.getByRole('button',{name:'Explore with the ball'}).click();
  const movement=page.getByRole('region',{name:'Ball movement'});
  await movement.getByRole('button',{name:'Concourse junction',exact:true}).click();
  await movement.getByRole('button',{name:'West lift · ground',exact:true}).click();
  const nearby=page.getByRole('region',{name:'Nearby location'});
  await expect(nearby).toContainText('Operational');
  await expect(nearby.getByRole('button',{name:'Up to Platform level'})).toBeVisible();
  await page.getByRole('button',{name:'Simulate west lift outage'}).click();
  await expect(nearby).toContainText('Out of service');
  await expect(nearby.getByRole('button',{name:'Up to Platform level'})).toHaveCount(0);
});
