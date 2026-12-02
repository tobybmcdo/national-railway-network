export async function decodeMapTile(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  const {labels = [],...paths} = await new Response(stream).json();
  return {paths,labels};
}
