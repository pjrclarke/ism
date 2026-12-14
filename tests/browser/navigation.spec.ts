import {expect,test} from '@playwright/test';

test('guides from the current King’s Cross entrance with stairs avoided',async({page})=>{
  test.setTimeout(110_000);
  await page.route('**/api/**',request=>request.fulfill({status:404}));
  await page.goto('/');
  await page.getByRole('button',{name:'Euston Road entrance'}).click({timeout:55_000});
  await page.getByRole('button',{name:'Open navigation'}).click();
  const navigation=page.getByRole('dialog',{name:'Navigation'});
  await navigation.getByRole('checkbox',{name:'Avoid stairs'}).check();
  await navigation.getByLabel('Destination').selectOption('ticket');
  await navigation.getByRole('button',{name:'Show route'}).click();
  const route=page.locator('#game-route-status');
  await expect(route).toContainText('Preview route to Ticket Office');
  await page.getByRole('button',{name:'Open navigation'}).click();
  await navigation.getByLabel('Destination').selectOption('@toilets');
  await navigation.getByRole('button',{name:'Show route'}).click();
  await expect(route).toContainText('Preview route to South concourse toilets');
  await page.getByRole('button',{name:'Open navigation'}).click();
  await navigation.getByRole('checkbox',{name:'Step-free exploration'}).check();
  await navigation.getByLabel('Destination').selectOption('costa');
  await navigation.getByRole('button',{name:'Show route'}).click();
  await expect(route).toContainText('Follow the line to the lift');
  await page.getByRole('button',{name:'Pause game'}).click();
  const pause=page.getByRole('dialog',{name:'Exploration paused'});
  await pause.getByText('Change station',{exact:true}).click();
  await pause.getByLabel('Start from a mapped location').selectOption('concourse-lift-approach');
  await pause.getByRole('button',{name:'Start at this location'}).click();
  await page.keyboard.down('Shift');await page.keyboard.down('w');
  const travel=page.getByRole('button',{name:'Travel up to Mezzanine'});
  try{await expect(travel).toBeVisible({timeout:18_000});}
  finally{await page.keyboard.up('w');await page.keyboard.up('Shift');}
  await travel.click();
  await expect(page.locator('#game-floor')).toHaveText('Mezzanine',{timeout:22_000});
  await expect(route).toContainText('Follow the blue line',{timeout:15_000});
  await page.getByRole('button',{name:'Open navigation'}).click();
  await navigation.getByRole('button',{name:'Clear route'}).click();
  await expect(route).toBeHidden();
});
