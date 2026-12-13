import { expect, test } from '@playwright/test';
import riverside from '../../data/riverside-game.json' with {type:'json'};
import { demoLive } from '../../src/live';

test.beforeEach(async({page})=>{
  page.on('pageerror',error=>{throw error;});
  await page.addInitScript(()=>localStorage.setItem('stationway-game',JSON.stringify({quality:'low'})));
  await page.route('**/api/stations',request=>request.fulfill({json:[]}));
});

test('loads King’s Cross as a fullscreen game with a separate pause menu',async({page},info)=>{
  test.setTimeout(55_000);
  await page.goto('/');
  await expect(page.getByRole('heading',{name:'London King’s Cross',exact:true,level:1})).toBeVisible({timeout:15_000});
  await expect(page.locator('#game-world canvas')).toBeVisible({timeout:15_000});
  await expect(page.locator('#game-loading')).toBeHidden();
  await page.getByRole('region',{name:'Choose a station entrance'}).getByRole('button',{name:'Euston Road entrance'}).click();
  await page.screenshot({path:info.outputPath('kings-cross-entrance.png')});
  const size=await page.locator('#game-world canvas').boundingBox();
  expect(size?.width).toBe(page.viewportSize()?.width);
  expect(size?.height).toBe(page.viewportSize()?.height);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog',{name:'Exploration paused'})).toBeVisible();
  await page.getByRole('button',{name:'Accessible non-visual exploration'}).click();
  await expect(page.getByRole('dialog',{name:'Accessible exploration'})).toContainText('Euston Road entrance');
  await page.getByRole('button',{name:'West side of King’s Cross Square',exact:true}).click();
  await page.getByRole('button',{name:'King’s Cross Square',exact:true}).click();
  await expect(page.locator('#game-text-location')).toContainText('King’s Cross Square');
});

test('rolls up a physical staircase and changes floors with WASD',async({page},info)=>{
  test.setTimeout(55_000);
  await page.goto('/?station=riverside-demo');
  await expect(page.locator('#game-loading')).toBeHidden({timeout:15_000});
  await expect(page.locator('#game-floor')).toHaveText('Concourse');
  await page.screenshot({path:info.outputPath('physical-level.png')});
  await page.keyboard.down('w');
  try{await expect(page.locator('#game-floor')).toHaveText('Platform level',{timeout:22_000});}
  finally{await page.keyboard.up('w');}
  await page.screenshot({path:info.outputPath('riverside-platform.png')});
  await page.keyboard.press('c');
  await expect(page.locator('#game-message')).toHaveText('Close-follow camera');
  await page.keyboard.down('s');
  try{await expect(page.locator('#game-floor')).toHaveText('Concourse',{timeout:20_000});}
  finally{await page.keyboard.up('s');}
});

test('calls, boards and rides a kinematic lift both ways and blocks boarding after an outage',async({page},info)=>{
  test.setTimeout(115_000);
  await page.route('**/api/stations/lift-test',request=>request.fulfill({json:{...riverside,id:'lift-test',demonstration:false,game:{...riverside.game,spawns:['west-upper-approach']}}}));
  let failed=false;
  await page.route('**/api/stations/lift-test/live',request=>request.fulfill({json:{...demoLive(failed),mode:'live'}}));
  await page.goto('/?station=lift-test');
  await expect(page.locator('#game-loading')).toBeHidden({timeout:15_000});
  await expect(page.getByRole('button',{name:'E West lift'})).toBeVisible();
  await page.keyboard.press('e');
  await page.getByRole('button',{name:'Call lift',exact:true}).click();
  await expect(page.getByRole('region',{name:'Nearby station information'})).toContainText('Doors open',{timeout:20_000});
  await page.screenshot({path:info.outputPath('lift-doors-open.png')});
  await page.keyboard.down('Shift');
  await page.keyboard.down('s');
  try{await expect(page.getByRole('button',{name:'Travel down to Concourse'})).toBeVisible({timeout:8000});}
  finally{await page.keyboard.up('s');await page.keyboard.up('Shift');}
  await page.getByRole('button',{name:'Travel down to Concourse'}).click();
  await expect(page.locator('#game-message')).toContainText('Lift arrived at Concourse.',{timeout:20_000});
  await expect(page.locator('#game-floor')).toHaveText('Concourse');
  await page.keyboard.down('s');
  try{await expect(page.getByRole('region',{name:'Nearby station information'})).toBeHidden({timeout:8000});}
  finally{await page.keyboard.up('s');}
  await page.keyboard.down('Shift');
  await page.keyboard.down('w');
  try{await expect(page.getByRole('button',{name:'Travel up to Platform level'})).toBeVisible({timeout:9000});}
  finally{await page.keyboard.up('w');await page.keyboard.up('Shift');}
  await page.getByRole('button',{name:'Travel up to Platform level'}).click();
  await expect(page.locator('#game-message')).toContainText('Lift arrived at Platform level.',{timeout:20_000});
  failed=true;
  await page.reload();
  await expect(page.locator('#game-loading')).toBeHidden({timeout:15_000});
  await expect(page.getByRole('button',{name:'E West lift'})).toBeVisible();
  await page.keyboard.press('e');
  await expect(page.getByRole('region',{name:'Nearby station information'})).toContainText('Out of service');
  await expect(page.getByRole('button',{name:'Travel up to Platform level'})).toHaveCount(0);
});

test('carries the marble up an operating escalator after movement input is released',async({page})=>{
  test.setTimeout(55_000);
  await page.route('**/api/stations/escalator-test',request=>request.fulfill({json:{...riverside,id:'escalator-test',game:{...riverside.game,spawns:['escalator']}}}));
  await page.goto('/?station=escalator-test');
  await expect(page.locator('#game-loading')).toBeHidden({timeout:15_000});
  await page.keyboard.down('w');
  try{await expect(page.locator('#game-floor')).toHaveText('Between levels',{timeout:8000});}
  finally{await page.keyboard.up('w');}
  await expect(page.locator('#game-floor')).toHaveText('Platform level',{timeout:15_000});
});

test('rolls up the physical ramp with step-free exploration enabled',async({page})=>{
  test.setTimeout(55_000);
  await page.route('**/api/stations/ramp-test',request=>request.fulfill({json:{...riverside,id:'ramp-test',game:{...riverside.game,spawns:['ramp']}}}));
  await page.goto('/?station=ramp-test');
  await expect(page.locator('#game-loading')).toBeHidden({timeout:15_000});
  await page.getByRole('button',{name:'Pause game'}).click();
  const menu=page.getByRole('dialog',{name:'Exploration paused'});
  await expect(menu).toBeVisible();
  await menu.getByText('Accessibility and graphics',{exact:true}).click();
  await page.getByLabel('Step-free exploration',{exact:true}).check();
  await menu.getByRole('button',{name:'Resume exploration',exact:true}).last().click();
  await expect(menu).toBeHidden();
  await page.keyboard.down('ArrowUp');
  try{await expect(page.locator('#game-floor')).toHaveText('Platform level',{timeout:22_000});}
  finally{await page.keyboard.up('ArrowUp');}
});

test('opens a shop card in the world and dismisses it after rolling away',async({page},info)=>{
  test.setTimeout(55_000);
  await page.route('**/api/stations/shop-test',request=>request.fulfill({json:{...riverside,id:'shop-test',game:{...riverside.game,spawns:['coffee']}}}));
  await page.goto('/?station=shop-test');
  await expect(page.getByRole('button',{name:'E Platform Coffee'})).toBeVisible({timeout:15_000});
  await page.keyboard.press('e');
  const panel=page.getByRole('region',{name:'Nearby station information'});
  await expect(panel).toContainText('08:00–18:00 (simulated)');
  await page.screenshot({path:info.outputPath('riverside-shop.png')});
  await page.keyboard.down('d');
  try{await expect(panel).toBeHidden({timeout:10_000});}
  finally{await page.keyboard.up('d');}
});

test('step-free mode keeps the physical stair and escalator entrances closed',async({page})=>{
  test.setTimeout(65_000);
  await page.route('**/api/stations/access-test',request=>request.fulfill({json:{...riverside,id:'access-test',game:{...riverside.game,spawns:['stair','escalator']}}}));
  await page.goto('/?station=access-test');
  await expect(page.locator('#game-loading')).toBeHidden({timeout:18_000});
  await page.getByRole('button',{name:'Pause game'}).click();
  const menu=page.getByRole('dialog',{name:'Exploration paused'});
  await menu.getByText('Accessibility and graphics',{exact:true}).click();
  await menu.getByLabel('Step-free exploration',{exact:true}).check();
  await menu.getByRole('button',{name:'Resume exploration',exact:true}).last().click();
  await page.keyboard.down('w');
  try{await expect(page.locator('#game-prompt-warning')).toContainText('does not meet');await page.waitForTimeout(1250);}
  finally{await page.keyboard.up('w');}
  await expect(page.locator('#game-floor')).toHaveText('Concourse');
  await page.getByRole('button',{name:'Pause game'}).click();
  await menu.getByText('Change station',{exact:true}).click();
  await menu.getByLabel('Start from a mapped location').selectOption('escalator');
  await menu.getByRole('button',{name:'Start at this location'}).click();
  await expect(page.locator('#game-prompt-title')).toHaveText('East escalator');
  await page.keyboard.down('w');
  try{await expect(page.locator('#game-prompt-warning')).toContainText('does not meet');await page.waitForTimeout(1250);}
  finally{await page.keyboard.up('w');}
  await expect(page.locator('#game-floor')).toHaveText('Concourse');
});
