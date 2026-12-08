// Measured sizing. Callers supply live object-local geometry dimensions;
// never supply a world-axis bounding box, whose width changes with rotation.
// The scene remains responsible for collision, boundary and height validation.
export const FURNITURE_SCALE_LIMITS=Object.freeze({min:.3,max:2});
const axes=new Set(['width','depth','height']);
const EPS=1e-10;

export function furnitureDimensions({shape,scale}) {
  if(!shape||!Number.isFinite(scale)||scale<FURNITURE_SCALE_LIMITS.min-EPS||scale>FURNITURE_SCALE_LIMITS.max+EPS)
    throw Error('家具比例需要在 0.3 到 2 之间');
  // Renderer ratios divide two products, so legal endpoints can differ by a
  // floating-point ulp. Normalize only within EPS; real out-of-range sizes fail.
  scale=Math.max(FURNITURE_SCALE_LIMITS.min,Math.min(FURNITURE_SCALE_LIMITS.max,scale));
  const width=shape.width,depth=shape.depth;
  const height=shape.height??(Number.isFinite(shape.top)&&Number.isFinite(shape.bottom)?shape.top-shape.bottom:NaN);
  if(![width,depth,height].every(value=>Number.isFinite(value)&&value>0))
    throw Error('暂时无法读取家具的真实尺寸，请重新选择后重试');
  const dimensions={width,depth,height,scale,minScale:FURNITURE_SCALE_LIMITS.min,maxScale:FURNITURE_SCALE_LIMITS.max};
  dimensions.limits=Object.fromEntries([...axes].map(axis=>[axis,{
    min:dimensions[axis]*FURNITURE_SCALE_LIMITS.min/scale,
    max:dimensions[axis]*FURNITURE_SCALE_LIMITS.max/scale,
  }]));
  return dimensions;
}

/** Return the single proportional scale needed to reach a measured metre size.
 * Other dimensions change proportionally; this does not implement axis stretching.
 * Keep full precision in storage and format only the displayed numbers.
 */
export function scaleForFurnitureDimension({shape,scale,dimension,target}) {
  const dimensions=furnitureDimensions({shape,scale});
  if(!axes.has(dimension))throw Error('请选择宽度、深度或高度');
  if(!Number.isFinite(target)||target<=0)throw Error('家具尺寸需要是大于 0 的米制数值');
  const next=dimensions.scale*(target/dimensions[dimension]);
  const {min,max}=FURNITURE_SCALE_LIMITS;
  if(!Number.isFinite(next)||next<min-EPS||next>max+EPS)
    throw Error('这个尺寸超出当前家具可调整范围（原始比例的 0.3 到 2 倍）');
  return Math.max(min,Math.min(max,next));
}

/** +/- controls move the selected measured dimension by ten centimetres. */
export function stepFurnitureDimension({shape,scale,dimension,delta}) {
  if(delta!==.1&&delta!==-.1)throw Error('尺寸微调每次需要为 0.1 米');
  const dimensions=furnitureDimensions({shape,scale});
  if(!axes.has(dimension))throw Error('请选择宽度、深度或高度');
  return scaleForFurnitureDimension({shape,scale,dimension,target:dimensions[dimension]+delta});
}


export const AXIS_SCALE_LIMITS=Object.freeze({min:.1,max:10});
const dimensionAxes=Object.freeze({width:'x',height:'y',depth:'z'});

/** Current dimensions already include uniform and independent-axis factors.
 * Change only the requested factor; the remaining dimensions stay untouched.
 */
export function axisScaleForDimension({shape,axisScale,dimension,target}) {
  if(!axes.has(dimension))throw Error('请选择宽度、深度或高度');
  const axis=dimensionAxes[dimension];
  if(axisScale!==undefined&&(!axisScale||typeof axisScale!=='object'||
      ![Object.prototype,null].includes(Object.getPrototypeOf(axisScale))))throw Error('三轴尺寸比例无效');
  const factors={x:1,y:1,z:1},limits=AXIS_SCALE_LIMITS;
  for(const key of Reflect.ownKeys(axisScale||{})) {
    const descriptor=Object.getOwnPropertyDescriptor(axisScale,key);
    if(typeof key!=='string'||!Object.hasOwn(factors,key)||!Object.hasOwn(descriptor,'value'))throw Error('三轴尺寸字段无效');
    const value=descriptor.value;
    if(!Number.isFinite(value)||value<limits.min-EPS||value>limits.max+EPS)throw Error('三轴尺寸比例需要在 0.1 到 10 之间');
    factors[key]=Math.max(limits.min,Math.min(limits.max,value));
  }
  const dimensions=furnitureDimensions({shape,scale:1});
  if(!Number.isFinite(target)||target<=0)throw Error('家具或设备尺寸需要是大于 0 的米制数值');
  const next=factors[axis]*target/dimensions[dimension];
  if(!Number.isFinite(next)||next<limits.min-EPS||next>limits.max+EPS)throw Error('这个尺寸超出可调整范围（三轴比例的 0.1 到 10 倍）');
  return {...factors,[axis]:Math.max(limits.min,Math.min(limits.max,next))};
}
