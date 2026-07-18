import { createPublicClient, http } from 'viem'
import { optimism } from 'viem/chains'

const HATS_CONTRACT = '0x3bc1A0Ad72417f2d411118085256fC53CBdDd137'

const publicClient = createPublicClient({
  chain: optimism,
  transport: http('https://1rpc.io/op'),
})

async function main() {
  console.log('Reading ZAO Hats Tree 226 Current State\n')
  
  const currentBlock = await publicClient.getBlockNumber()
  console.log(`Current block: ${currentBlock.toString()}`)
  
  // Query recent events (last 30 days = ~2.6M blocks on Optimism)
  const fromBlock = currentBlock - 2600000n

  try {
    console.log(`Querying for HatCreated events between blocks ${fromBlock.toString()} and ${currentBlock.toString()}...\n`)

    const hatsCreatedTopic = '0x9c44e02add6d0f96b06cd08b0a6a4a4f0e14e41f9a50a7e4c2bb59cdbf2f1e14'

    const logs = await publicClient.getLogs({
      address: HATS_CONTRACT as `0x${string}`,
      fromBlock: fromBlock,
    })

    console.log(`Total logs: ${logs.length}\n`)

    // Show a sample
    console.log('Sample logs:')
    logs.slice(0, 5).forEach((log, i) => {
      console.log(`${i}: Block ${log.blockNumber} - ${log.transactionHash?.substring(0, 10)}...`)
    })

    // Try an alternative: directly query the contract state for tree 226
    console.log('\n\nDirect Contract Query Attempt:')
    console.log('Tree 226 Top Hat ID (hex): 0xe200000000000000000000000000000000000000000000000000000000000000')
    console.log('Tree 226 Top Hat ID (bigint): ' + (226n << 248n).toString())

  } catch (err) {
    console.error('Error:', (err as Error).message)
  }
}

main().catch(console.error)
