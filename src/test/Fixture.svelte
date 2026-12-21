<script lang="ts">
  let count = $state(0);
</script>

<p data-testid="label">Hello fixture</p>
<button onclick={() => count++}>Clicked {count}</button>
