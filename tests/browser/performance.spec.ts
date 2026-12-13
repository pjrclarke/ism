import { expect, test } from '@playwright/test';

test.use({viewport:{width:1000,height:700},deviceScaleFactor:3});

test('bounds graphics work and stops drawing while idle, paused or hidden',async({page})=>{
  test.setTimeout(90_000);
  await page.route('**/api/**',request=>request.fulfill({status:404}));
  await page.addInitScript(()=>{
    let count=0;
    for(const method of ['drawElements','drawArrays','drawElementsInstanced','drawArraysInstanced'] as const){
      const prototype=WebGL2RenderingContext.prototype;
      const original=prototype[method] as (...args:number[])=>void;
      Object.defineProperty(prototype,method,{value:function(this:WebGL2RenderingContext,...args:number[]){
        count++;
        original.apply(this,args);
      }});
    }
    document.addEventListener('perf-sample',()=>{document.documentElement.dataset.draws=String(count);});
  });
  await page.goto('/');
  await page.getByRole('button',{name:'Euston Road entrance'}).click({timeout:55_000});
  const count=()=>page.evaluate(()=>{
    document.dispatchEvent(new Event('perf-sample'));
    return Number(document.documentElement.dataset.draws);
  });
  const canvas=page.locator('#game-world canvas');
  expect(await canvas.evaluate((node:HTMLCanvasElement)=>node.width*node.height)).toBeLessThanOrEqual(1_100_000);
  async function expectQuiet(){
    await expect.poll(async()=>{
      const before=await count();
      await page.waitForTimeout(420);
      return (await count())-before;
    },{timeout:12_000}).toBe(0);
  }
  await expectQuiet();
  const before=await count();
  await page.keyboard.down('w');
  try{await expect.poll(count).toBeGreaterThan(before);}
  finally{await page.keyboard.up('w');}
  await page.getByRole('button',{name:'Pause game'}).click();
  await expectQuiet();
  await page.getByRole('button',{name:'Resume exploration',exact:true}).last().click();
  await page.evaluate(()=>{
    Object.defineProperty(document,'hidden',{configurable:true,get:()=>true});
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expectQuiet();
});
