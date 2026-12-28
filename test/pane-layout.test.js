const {test}=require('node:test');
const assert=require('node:assert/strict');
const {paneRects}=require('../src/pane-layout');
for(const count of [1,2,3,4,5,8,13,20]) {
  test(`${count} pane frames fit without overlap`,()=>{
    const area={x:280,y:64,width:1700,height:1000};
    const rects=paneRects(count,area);
    assert.equal(rects.length,count);
    for(const [i,r] of rects.entries()){
      assert(r.width>4&&r.height>38);
      assert(r.x>=area.x&&r.y>=area.y&&r.x+r.width<=area.x+area.width&&r.y+r.height<=area.y+area.height);
      for(const other of rects.slice(i+1))assert(r.x+r.width<=other.x||other.x+other.width<=r.x||r.y+r.height<=other.y||other.y+other.height<=r.y);
    }
  });
}
