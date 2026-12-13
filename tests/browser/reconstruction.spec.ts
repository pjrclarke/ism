import { expect,test } from '@playwright/test';
import type { Page } from '@playwright/test';

async function afterRender(page:Page){
  await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
}

test('captures the registered station, western entrance and mezzanine during gameplay',async({page},info)=>{
  test.setTimeout(95_000);
  await page.setViewportSize({width:1440,height:950});
  await page.addInitScript(()=>localStorage.setItem('stationway-game',JSON.stringify({quality:'low',motion:true})));
  await page.route('**/api/stations',request=>request.fulfill({json:[]}));
  await page.goto('/');
  const starts=page.getByRole('region',{name:'Choose a station entrance'});
  await expect(starts).toBeVisible({timeout:24_000});
  await starts.getByRole('button',{name:'Pancras Road entrance'}).click();
  await expect(page.locator('#game-floor')).toHaveText('Ground level');
  await afterRender(page);
  await page.screenshot({path:info.outputPath('kgx-western-entrance.png')});
  await page.keyboard.press('KeyC');
  await expect(page.locator('#game-message')).toHaveText('Close-follow camera');
  await page.keyboard.press('KeyC');
  await expect(page.locator('#game-message')).toHaveText('Overhead camera');
  await afterRender(page);
  await page.screenshot({path:info.outputPath('kgx-overhead.png')});
  await page.getByRole('button',{name:'Pause game'}).click();
  const menu=page.getByRole('dialog',{name:'Exploration paused'});
  await menu.getByText('Controls',{exact:true}).click();
  await menu.getByRole('button',{name:'Reset camera'}).click();
  await menu.getByText('Change station',{exact:true}).click();
  await menu.getByLabel('Start from a mapped location').selectOption('mezz-south');
  await menu.getByRole('button',{name:'Start at this location'}).click();
  await expect(page.locator('#game-floor')).toHaveText('Mezzanine');
  await afterRender(page);
  await page.screenshot({path:info.outputPath('kgx-mezzanine.png')});
});

test('rides a physical King’s Cross preview escalator and the simulated lift',async({page},info)=>{
  test.setTimeout(130_000);
  await page.setViewportSize({width:1000,height:690});
  await page.addInitScript(()=>localStorage.setItem('stationway-game',JSON.stringify({quality:'low',motion:true})));
  await page.route('**/api/stations',request=>request.fulfill({json:[]}));
  await page.goto('/');
  await page.getByRole('region',{name:'Choose a station entrance'}).getByRole('button',{name:'Euston Road entrance'}).click({timeout:24_000});
  await afterRender(page);
  await page.screenshot({path:info.outputPath('kgx-euston.png')});
  async function startAt(id:string){
    await page.getByRole('button',{name:'Pause game'}).click();
    const menu=page.getByRole('dialog',{name:'Exploration paused'});
    const chooser=menu.getByLabel('Start from a mapped location');
    if(!await chooser.isVisible())await menu.getByText('Change station',{exact:true}).click();
    await chooser.selectOption(id);
    await menu.getByRole('button',{name:'Start at this location'}).click();
  }
  await startAt('north-escalator-approach');
  await page.keyboard.down('w');
  try{
    await expect(page.locator('#game-floor')).toHaveText('Mezzanine',{timeout:26_000});
  }catch(error){
    await page.screenshot({path:info.outputPath('kgx-escalator-failure.png')});
    throw error;
  }finally{await page.keyboard.up('w');}
  await expect(page.locator('#game-distance')).toContainText('m rolled');
  await startAt('concourse-lift-approach');
  await page.keyboard.down('Shift');await page.keyboard.down('w');
  try{await expect(page.getByRole('button',{name:'E Concourse lift by Pret'})).toBeVisible();}
  finally{await page.keyboard.up('w');await page.keyboard.up('Shift');}
  await page.keyboard.press('e');
  await expect(page.getByRole('region',{name:'Nearby station information'})).toContainText('Simulated connection');
  const travel=page.getByRole('button',{name:'Travel up to Mezzanine'});
  if(!await travel.isVisible()){
    await page.keyboard.down('Shift');await page.keyboard.down('w');
    try{await expect(travel).toBeVisible({timeout:15_000});}
    finally{await page.keyboard.up('w');await page.keyboard.up('Shift');}
  }
  await travel.click();
  await expect(page.locator('#game-message')).toHaveText('Lift arrived at Mezzanine.',{timeout:25_000});
  await expect(page.locator('#game-floor')).toHaveText('Mezzanine');
  await page.keyboard.down('Shift');await page.keyboard.down('s');
  try{
    await expect(page.getByRole('button',{name:'E Concourse lift by Pret'})).toBeHidden({timeout:15_000});
  }finally{await page.keyboard.up('s');await page.keyboard.up('Shift');}
  await expect(page.locator('#game-floor')).toHaveText('Mezzanine');
  await afterRender(page);
  await page.screenshot({path:info.outputPath('kgx-lift.png')});
});
