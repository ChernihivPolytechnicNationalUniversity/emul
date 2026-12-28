export type Matrix = readonly [number,number,number,number,number,number]
type Visit = (tag: string, attributes: Record<string,string>, frame: Matrix) => void

const identity: Matrix = [1,0,0,1,0,0]

export function multiply([a,b,c,d,e,f]: Matrix, [g,h,i,j,k,l]: Matrix): Matrix {
  return [a*g+c*h,b*g+d*h,a*i+c*j,b*i+d*j,a*k+c*l+e,b*k+d*l+f]
}

export const at = ([a,b,c,d,e,f]: Matrix, x: number, y: number) => ({ x: a*x+c*y+e,y: b*x+d*y+f })

function primitive(name: string, n: number[]): Matrix {
  switch (name) {
    case "matrix": return n as unknown as Matrix
    case "translate": return [1,0,0,1,n[0],n[1] ?? 0]
    case "scale": return [n[0],0,0,n[1] ?? n[0],0,0]
    case "rotate": {
      const turn = n[0]*Math.PI/180
      const spin: Matrix = [Math.cos(turn),Math.sin(turn),-Math.sin(turn),Math.cos(turn),0,0]
      return n.length < 3 ? spin : multiply(multiply([1,0,0,1,n[1],n[2]],spin),[1,0,0,1,-n[1],-n[2]])
    }
  }
  throw Error("Unknown transform "+name)
}

export function transformOf(text = ""): Matrix {
  return [...text.matchAll(/(\w+)\(([^)]*)\)/g)].map(([,name,numbers]) => primitive(name,numbers.trim().split(/[\s,]+/).map(Number))).reduce(multiply,identity)
}

function viewport({ x = "0",y = "0",width,height,viewBox }: Record<string,string>): Matrix {
  if (!viewBox) return [1,0,0,1,+x,+y]
  const [left,top,w,h] = viewBox.split(" ").map(Number)
  const scale = Math.min(+width/w,+height/h)
  return [scale,0,0,scale,+x+(+width-w*scale)/2-left*scale,+y+(+height-h*scale)/2-top*scale]
}

export function walk(markup: string, visit: Visit) {
  const stack: Matrix[] = [identity]
  for (const [,closing,tag,body,empty] of markup.matchAll(/<(\/?)([\w-]+)((?:[^>"]|"[^"]*")*?)(\/?)>/g)) {
    if (closing) {
      stack.pop()
      continue
    }
    const attributes = Object.fromEntries([...body.matchAll(/([\w:-]+)="([^"]*)"/g)].map(m => [m[1],m[2]]))
    let frame = multiply(stack.at(-1)!,transformOf(attributes.transform))
    visit(tag,attributes,frame)
    if (tag === "svg") frame = multiply(frame,viewport(attributes))
    if (!empty) stack.push(frame)
  }
  if (stack.length !== 1) throw Error("Unbalanced markup")
}
