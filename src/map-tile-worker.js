self.addEventListener('message',async ({data:{id,buffer}}) => {
  try {
    const stream = new Blob([buffer]).stream().pipeThrough(new DecompressionStream('gzip'));
    const {labels = [],...paths} = await new Response(stream).json();
    self.postMessage({id,tile:{labels,paths}});
  } catch (error) {
    self.postMessage({id,error:error.message});
  }
});
