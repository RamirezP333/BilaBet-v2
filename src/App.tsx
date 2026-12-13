import { useEffect, useMemo, useState } from 'react'
import './App.css'
import { supabase } from './lib/supabaseClient'
import {
  generateMarketsForRound,
  getPlayerMarketMinOdds,
  type Player,
  type PlayerMatchStat,
  type PlayerPosition,
} from './lib/odds'

const asset = (path: string) => `${import.meta.env.BASE_URL}${path}`

type Profile = {
  id: string
  username: string
  auth_email: string
  role: 'user' | 'admin'
  points: number
  current_streak: number
  best_streak: number
  credits: number
  last_collected_round_id: string | null
}

type Round = {
  id: string
  round_number: number
  rival: string
  closes_at: string
  status: 'draft' | 'open' | 'validated'
  credit_collection_enabled: boolean
  bilawal_goals: number | null
  rival_goals: number | null
  halftime_bilawal_goals: number | null
  halftime_rival_goals: number | null
  match_total_cards: number | null
}

type Market = {
  id: string
  round_id: string
  market_type: string
  player_id: string | null
  label: string
  odds: number
  is_active: boolean
  manual_odds: boolean
  status: 'pending' | 'won' | 'lost' | 'void'
  sort_order: number
}

type Bet = {
  id: string
  round_id: string
  user_id: string
  market_id: string
  credits: number
  odds_at_bet: number
  status: 'pending' | 'won' | 'lost' | 'void'
  points_won: number
}

type ExactScoreBet = {
  id: string
  round_id: string
  user_id: string
  bilawal_goals: number
  rival_goals: number
  status: 'pending' | 'won' | 'lost'
  points_won: number
}

type LeagueTeam = {
  id: string
  name: string
  played: number
  won: number
  drawn: number
  lost: number
  goals_for: number
  goals_against: number
  points: number
}

type RoundPlayer = {
  round_id: string
  player_id: string
  betting_available: boolean
  played_final: boolean
}

type MatchStatInput = {
  goals: string
  assists: string
  yellow_cards: string
  red_cards: string
}

const positionLabels: Record<PlayerPosition, string> = {
  portero: 'Portero',
  defensa: 'Defensa',
  medio: 'Medio',
  delantero: 'Delantero',
}

const marketGroupLabels: Record<string, string> = {
  RESULT_WIN_DRAW: 'Resultado del partido',
  RESULT_WIN: 'Resultado del partido',
  BTTS_YES: 'Ambos marcan - Partido completo',
  BTTS_NO: 'Ambos marcan - Partido completo',
  BTTS_FIRST_HALF_YES: 'Ambos marcan - 1ª parte',
  BTTS_FIRST_HALF_NO: 'Ambos marcan - 1ª parte',
  TEAM_GOALS_3_PLUS: 'Goles de Bilawal',
  TEAM_GOALS_4_PLUS: 'Goles de Bilawal',
  TEAM_GOALS_5_PLUS: 'Goles de Bilawal',
  TEAM_GOALS_6_PLUS: 'Goles de Bilawal',
  TEAM_GOALS_7_PLUS: 'Goles de Bilawal',
  MATCH_CARDS_1_PLUS: 'Tarjetas totales del partido',
  MATCH_CARDS_2_PLUS: 'Tarjetas totales del partido',
  MATCH_CARDS_3_PLUS: 'Tarjetas totales del partido',
  PLAYER_GOAL: 'Jugador - Anotará',
  PLAYER_ASSIST: 'Jugador - Asistirá',
  PLAYER_GOAL_OR_ASSIST: 'Jugador - Anotará o asistirá',
  PLAYER_CARD: 'Jugador - Tarjeta',
}

function getPlayerPositionsLabel(player: Player) {
  const positions: PlayerPosition[] = player.positions?.length
    ? player.positions
    : player.position
      ? [player.position]
      : ['medio']

  return positions.map((position) => positionLabels[position]).join(' / ')
}

function normalizeUsername(value: string) {
  return value.trim().toLowerCase().replace('@', '').replace(/\s+/g, '')
}

function authEmailFromUsername(username: string) {
  return `${username}@bilabet.local`
}

function formatPoints(value: number | string | null | undefined) {
  return Number(value || 0).toFixed(1)
}

function formatDate(value: string) {
  return new Date(value).toLocaleString('es-ES', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function isRoundClosed(round: Round | null) {
  if (!round) return true
  if (round.status !== 'open') return true
  return Date.now() >= new Date(round.closes_at).getTime()
}

function emptyMatchStatInput(): MatchStatInput {
  return {
    goals: '',
    assists: '',
    yellow_cards: '',
    red_cards: '',
  }
}

function parseNonNegativeInt(value: string) {
  const number = Number(value || 0)
  if (!Number.isFinite(number) || number < 0) return 0
  return Math.floor(number)
}

function App() {
  const [loading, setLoading] = useState(true)
  const [sessionUserId, setSessionUserId] = useState<string | null>(null)

  const [authMode, setAuthMode] = useState<'login' | 'register'>('login')
  const [authUsername, setAuthUsername] = useState('')
  const [authPassword, setAuthPassword] = useState('')
  const [authError, setAuthError] = useState('')

  const [profile, setProfile] = useState<Profile | null>(null)
  const [profiles, setProfiles] = useState<Profile[]>([])
  const [players, setPlayers] = useState<Player[]>([])
  const [leagueTeams, setLeagueTeams] = useState<LeagueTeam[]>([])
  const [rounds, setRounds] = useState<Round[]>([])
  const [currentRound, setCurrentRound] = useState<Round | null>(null)
  const [roundPlayers, setRoundPlayers] = useState<RoundPlayer[]>([])
  const [finalPlayed, setFinalPlayed] = useState<Record<string, boolean>>({})
  const [markets, setMarkets] = useState<Market[]>([])
  const [bets, setBets] = useState<Bet[]>([])
  const [exactBet, setExactBet] = useState<ExactScoreBet | null>(null)
  const [playerStats, setPlayerStats] = useState<PlayerMatchStat[]>([])

  const [showAdminPanel, setShowAdminPanel] = useState(false)

  const [playerName, setPlayerName] = useState('')
  const [playerPositions, setPlayerPositions] = useState<PlayerPosition[]>(['medio'])

  const [selectedTeamId, setSelectedTeamId] = useState('')
  const [teamForm, setTeamForm] = useState({
    name: '',
    played: 0,
    won: 0,
    drawn: 0,
    lost: 0,
    goals_for: 0,
    goals_against: 0,
    points: 0,
  })

  const [roundRival, setRoundRival] = useState('')
  const [roundClose, setRoundClose] = useState('')
  const [availablePlayerIds, setAvailablePlayerIds] = useState<string[]>([])

  const [betSlip, setBetSlip] = useState<Record<string, number>>({})
  const [openMarketGroups, setOpenMarketGroups] = useState<Record<string, boolean>>({})
  const [exactBilawal, setExactBilawal] = useState('')
  const [exactRival, setExactRival] = useState('')

  const [validateBilawal, setValidateBilawal] = useState('')
  const [validateRival, setValidateRival] = useState('')
  const [validateHalftimeBilawal, setValidateHalftimeBilawal] = useState('')
  const [validateHalftimeRival, setValidateHalftimeRival] = useState('')
  const [validateMatchTotalCards, setValidateMatchTotalCards] = useState('')
  const [matchStatInputs, setMatchStatInputs] = useState<Record<string, MatchStatInput>>({})

  const isAdmin = profile?.role === 'admin'

  const activePlayers = useMemo(
    () => players.filter((player) => player.active),
    [players],
  )

  const roundPlayersForCurrentRound = useMemo(() => {
    const ids = new Set(roundPlayers.map((rp) => rp.player_id))
    return players.filter((player) => ids.has(player.id))
  }, [players, roundPlayers])

  const sortedLeague = useMemo(() => {
    return [...leagueTeams].sort((a, b) => {
      if (b.points !== a.points) return b.points - a.points

      const gdA = a.goals_for - a.goals_against
      const gdB = b.goals_for - b.goals_against

      if (gdB !== gdA) return gdB - gdA
      return b.goals_for - a.goals_for
    })
  }, [leagueTeams])

  const sortedRanking = useMemo(() => {
    return [...profiles].sort((a, b) => {
      if (Number(b.points) !== Number(a.points)) return Number(b.points) - Number(a.points)
      return a.username.localeCompare(b.username)
    })
  }, [profiles])

  const groupedMarkets = useMemo(() => {
    const groups: Record<string, Market[]> = {}

    for (const market of markets.filter((m) => m.is_active)) {
      const group = marketGroupLabels[market.market_type] || 'Otros'
      if (!groups[group]) groups[group] = []
      groups[group].push(market)
    }

    for (const key of Object.keys(groups)) {
      groups[key].sort((a, b) => a.sort_order - b.sort_order)
    }

    return groups
  }, [markets])

  const submittedBetMarkets = useMemo(() => {
    return bets.map((bet) => ({
      bet,
      market: markets.find((market) => market.id === bet.market_id),
    }))
  }, [bets, markets])

  const totalStaked = useMemo(() => {
    return Object.values(betSlip).reduce((acc, value) => acc + Number(value || 0), 0)
  }, [betSlip])

  const selectedBetCount = useMemo(() => {
    return Object.values(betSlip).filter((value) => Number(value || 0) > 0).length
  }, [betSlip])

  const potentialPoints = useMemo(() => {
    return Object.entries(betSlip).reduce((acc, [marketId, credits]) => {
      const market = markets.find((m) => m.id === marketId)
      if (!market) return acc
      return acc + Number(credits || 0) * Number(market.odds || 0)
    }, 0)
  }, [betSlip, markets])

  const canSubmitBets =
    !!currentRound &&
    currentRound.status === 'open' &&
    !isRoundClosed(currentRound) &&
    !!profile &&
    profile.credits > 0 &&
    selectedBetCount >= 2 &&
    totalStaked === profile.credits

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSessionUserId(data.session?.user?.id ?? null)
      setLoading(false)
    })

    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      setSessionUserId(session?.user?.id ?? null)
    })

    return () => {
      listener.subscription.unsubscribe()
    }
  }, [])

  useEffect(() => {
    loadData()
  }, [sessionUserId])

  useEffect(() => {
    if (activePlayers.length && availablePlayerIds.length === 0) {
      setAvailablePlayerIds(activePlayers.map((player) => player.id))
    }
  }, [activePlayers, availablePlayerIds.length])

  async function loadData() {
    const [
      profilesRes,
      playersRes,
      leagueRes,
      roundsRes,
      statsRes,
    ] = await Promise.all([
      supabase.from('profiles').select('*'),
      supabase.from('players').select('*').order('name'),
      supabase.from('league_teams').select('*'),
      supabase.from('rounds').select('*').order('round_number', { ascending: false }),
      supabase.from('player_match_stats').select('*'),
    ])

    if (profilesRes.data) setProfiles(profilesRes.data as Profile[])
    if (playersRes.data) setPlayers(playersRes.data as Player[])
    if (leagueRes.data) setLeagueTeams(leagueRes.data as LeagueTeam[])
    if (roundsRes.data) setRounds(roundsRes.data as Round[])
    if (statsRes.data) setPlayerStats(statsRes.data as PlayerMatchStat[])

    const latestRound = (roundsRes.data?.[0] as Round | undefined) || null
    setCurrentRound(latestRound)

    if (sessionUserId) {
      const { data: ownProfile } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', sessionUserId)
        .single()

      setProfile((ownProfile as Profile) || null)
    } else {
      setProfile(null)
    }

    if (latestRound) {
      const [marketsRes, roundPlayersRes] = await Promise.all([
        supabase
          .from('markets')
          .select('*')
          .eq('round_id', latestRound.id)
          .order('sort_order'),
        supabase
          .from('round_players')
          .select('*')
          .eq('round_id', latestRound.id),
      ])

      setMarkets((marketsRes.data as Market[]) || [])
      const loadedRoundPlayers = (roundPlayersRes.data as RoundPlayer[]) || []
      setRoundPlayers(loadedRoundPlayers)
      setFinalPlayed(
        Object.fromEntries(loadedRoundPlayers.map((rp) => [rp.player_id, rp.played_final !== false])),
      )

      if (sessionUserId) {
        const [betsRes, exactRes] = await Promise.all([
          supabase
            .from('bets')
            .select('*')
            .eq('round_id', latestRound.id)
            .eq('user_id', sessionUserId),
          supabase
            .from('exact_score_bets')
            .select('*')
            .eq('round_id', latestRound.id)
            .eq('user_id', sessionUserId)
            .maybeSingle(),
        ])

        setBets((betsRes.data as Bet[]) || [])
        setExactBet((exactRes.data as ExactScoreBet) || null)
      } else {
        setBets([])
        setExactBet(null)
      }
    } else {
      setMarkets([])
      setRoundPlayers([])
      setBets([])
      setExactBet(null)
    }
  }

  async function handleAuth() {
    setAuthError('')

    const cleanUsername = normalizeUsername(authUsername)

    if (!cleanUsername || !authPassword) {
      setAuthError('Rellena usuario y contraseña.')
      return
    }

    const authEmail = authEmailFromUsername(cleanUsername)

    if (authMode === 'register') {
      const { data, error } = await supabase.auth.signUp({
        email: authEmail,
        password: authPassword,
      })

      if (error) {
        setAuthError(error.message)
        return
      }

      if (!data.user) {
        setAuthError('No se pudo crear el usuario.')
        return
      }

      const { error: profileError } = await supabase.from('profiles').insert({
        id: data.user.id,
        username: cleanUsername,
        auth_email: authEmail,
      })

      if (profileError) {
        setAuthError(
          `${profileError.message}. Si aparece error de permisos, revisa que "Confirm email" esté desactivado en Supabase.`,
        )
        return
      }

      setAuthUsername('')
      setAuthPassword('')
      await loadData()
      return
    }

    const { data: profileLookup } = await supabase
      .from('profiles')
      .select('auth_email')
      .eq('username', cleanUsername)
      .maybeSingle()

    const emailToUse = profileLookup?.auth_email || authEmail

    const { error } = await supabase.auth.signInWithPassword({
      email: emailToUse,
      password: authPassword,
    })

    if (error) {
      setAuthError('Usuario o contraseña incorrectos.')
      return
    }

    setAuthUsername('')
    setAuthPassword('')
    await loadData()
  }

  async function logout() {
    await supabase.auth.signOut()
    setProfile(null)
    setSessionUserId(null)
    setBetSlip({})
    setShowAdminPanel(false)
  }

  async function savePlayer() {
    const name = playerName.trim()

    if (!name) {
      alert('Nombre obligatorio.')
      return
    }

    const { error } = await supabase.from('players').upsert(
      {
        name,
        position: playerPositions[0] || 'medio',
        positions: playerPositions,
        active: true,
      },
      { onConflict: 'name' },
    )

    if (error) {
      alert(error.message)
      return
    }

    setPlayerName('')
    setPlayerPositions(['medio'])
    await loadData()
  }

  async function togglePlayerActive(player: Player) {
    const { error } = await supabase
      .from('players')
      .update({ active: !player.active })
      .eq('id', player.id)

    if (error) alert(error.message)
    await loadData()
  }

  async function deletePlayer(player: Player) {
    const ok = confirm(
      `¿Eliminar a "${player.name}"?\n\nEsto también eliminará sus estadísticas históricas y lo quitará de las rondas donde estuviera disponible.`,
    )

    if (!ok) return

    const { error } = await supabase
      .from('players')
      .delete()
      .eq('id', player.id)

    if (error) {
      alert(error.message)
      return
    }

    await loadData()
  }

  function selectLeagueTeam(teamId: string) {
    setSelectedTeamId(teamId)

    if (!teamId) {
      setTeamForm({
        name: '',
        played: 0,
        won: 0,
        drawn: 0,
        lost: 0,
        goals_for: 0,
        goals_against: 0,
        points: 0,
      })
      return
    }

    const team = leagueTeams.find((item) => item.id === teamId)

    if (!team) return

    setTeamForm({
      name: team.name,
      played: team.played,
      won: team.won,
      drawn: team.drawn,
      lost: team.lost,
      goals_for: team.goals_for,
      goals_against: team.goals_against,
      points: team.points,
    })
  }

  async function saveLeagueTeam() {
    if (!teamForm.name.trim()) {
      alert('Nombre de equipo obligatorio.')
      return
    }

    const payload = {
      name: teamForm.name.trim(),
      played: Number(teamForm.played || 0),
      won: Number(teamForm.won || 0),
      drawn: Number(teamForm.drawn || 0),
      lost: Number(teamForm.lost || 0),
      goals_for: Number(teamForm.goals_for || 0),
      goals_against: Number(teamForm.goals_against || 0),
      points: Number(teamForm.points || 0),
    }

    const { error } = selectedTeamId
      ? await supabase
          .from('league_teams')
          .update(payload)
          .eq('id', selectedTeamId)
      : await supabase
          .from('league_teams')
          .upsert(payload, { onConflict: 'name' })

    if (error) {
      alert(error.message)
      return
    }

    setSelectedTeamId('')
    setTeamForm({
      name: '',
      played: 0,
      won: 0,
      drawn: 0,
      lost: 0,
      goals_for: 0,
      goals_against: 0,
      points: 0,
    })

    await loadData()
  }

  async function createRound() {
    if (!roundRival.trim() || !roundClose) {
      alert('Rellena rival y cierre de apuestas.')
      return
    }

    if (availablePlayerIds.length === 0) {
      alert('Selecciona jugadores disponibles.')
      return
    }

    const nextRoundNumber =
      rounds.length > 0
        ? Math.max(...rounds.map((round) => round.round_number)) + 1
        : 1

    const { data: newRound, error } = await supabase
      .from('rounds')
      .insert({
        round_number: nextRoundNumber,
        rival: roundRival.trim(),
        closes_at: new Date(roundClose).toISOString(),
        status: 'draft',
        credit_collection_enabled: false,
      })
      .select('*')
      .single()

    if (error || !newRound) {
      alert(error?.message || 'Error creando ronda.')
      return
    }

    const selectedPlayers = players.filter((player) =>
      availablePlayerIds.includes(player.id),
    )

    const generatedMarkets = generateMarketsForRound(selectedPlayers, playerStats, rounds)

    const { error: playersError } = await supabase.from('round_players').insert(
      activePlayers.map((player) => ({
        round_id: newRound.id,
        player_id: player.id,
        betting_available: availablePlayerIds.includes(player.id),
        played_final: true,
      })),
    )

    if (playersError) {
      alert(playersError.message)
      return
    }

    const { error: marketsError } = await supabase.from('markets').insert(
      generatedMarkets.map((market) => ({
        round_id: newRound.id,
        market_type: market.market_type,
        player_id: market.player_id,
        label: market.label,
        odds: market.odds,
        sort_order: market.sort_order,
      })),
    )

    if (marketsError) {
      alert(marketsError.message)
      return
    }

    setRoundRival('')
    setRoundClose('')
    await loadData()
  }

  async function activateCurrentRound() {
    if (!currentRound) return

    const { error } = await supabase
      .from('rounds')
      .update({
        status: 'open',
        credit_collection_enabled: true,
      })
      .eq('id', currentRound.id)

    if (error) {
      alert(error.message)
      return
    }

    await loadData()
  }

  async function updateMarketOdds(market: Market) {
    const value = prompt('Nueva cuota:', String(market.odds))

    if (!value) return

    const odds = Number(value.replace(',', '.'))

    const isPlayerMarket = market.market_type.startsWith('PLAYER_')
    const player = market.player_id
      ? players.find((item) => item.id === market.player_id)
      : null
    const minOdds = isPlayerMarket && player
      ? getPlayerMarketMinOdds(player, market.market_type)
      : isPlayerMarket
        ? 1.7
        : 1.1
    const maxOdds = isPlayerMarket ? 5 : 20

    if (!Number.isFinite(odds) || odds < minOdds || odds > maxOdds) {
      alert(
        isPlayerMarket
          ? `Las cuotas de este mercado deben estar entre ${minOdds.toFixed(1)} y 5.0.`
          : 'Cuota inválida.',
      )
      return
    }

    const { error } = await supabase
      .from('markets')
      .update({
        odds,
        manual_odds: true,
      })
      .eq('id', market.id)

    if (error) alert(error.message)
    await loadData()
  }

  async function toggleMarket(market: Market) {
    const { error } = await supabase
      .from('markets')
      .update({ is_active: !market.is_active })
      .eq('id', market.id)

    if (error) alert(error.message)
    await loadData()
  }

  async function collectCredits() {
    if (!currentRound) return

    const { error } = await supabase.rpc('collect_weekly_credits', {
      p_round_id: currentRound.id,
    })

    if (error) {
      alert(error.message)
      return
    }

    await loadData()
  }

  function toggleMarketGroup(groupName: string) {
    setOpenMarketGroups((current) => ({
      ...current,
      [groupName]: !(current[groupName] ?? groupName === 'Resultado del partido'),
    }))
  }

  function getMarketConflict(market: Market, currentSlip: Record<string, number>) {
    const selectedMarkets = Object.keys(currentSlip)
      .map((marketId) => markets.find((item) => item.id === marketId))
      .filter((item): item is Market => !!item)

    const teamGoalMarkets = new Set([
      'TEAM_GOALS_3_PLUS',
      'TEAM_GOALS_4_PLUS',
      'TEAM_GOALS_5_PLUS',
      'TEAM_GOALS_6_PLUS',
      'TEAM_GOALS_7_PLUS',
    ])

    if (teamGoalMarkets.has(market.market_type)) {
      const conflictingTeamGoal = selectedMarkets.find(
        (selected) =>
          teamGoalMarkets.has(selected.market_type) &&
          selected.market_type !== market.market_type,
      )

      if (conflictingTeamGoal) {
        return 'Solo puedes apostar a uno de los mercados de goles de Bilawal (3+, 4+, 5+, 6+ o 7+) por ronda.'
      }
    }

    const matchCardMarkets = new Set([
      'MATCH_CARDS_1_PLUS',
      'MATCH_CARDS_2_PLUS',
      'MATCH_CARDS_3_PLUS',
    ])

    if (matchCardMarkets.has(market.market_type)) {
      const conflictingMatchCards = selectedMarkets.find(
        (selected) =>
          matchCardMarkets.has(selected.market_type) &&
          selected.market_type !== market.market_type,
      )

      if (conflictingMatchCards) {
        return 'Solo puedes apostar a uno de los mercados de tarjetas totales (1+, 2+ o 3+) por ronda.'
      }
    }

    /*
    * RESULTADO DEL PARTIDO
    *
    * "Bilawal gana" implica "Bilawal gana o empata",
    * por lo que no tiene sentido permitir ambas.
    */
    const resultMarkets = new Set([
      'RESULT_WIN',
      'RESULT_WIN_DRAW',
    ])

    if (resultMarkets.has(market.market_type)) {
      const conflictingResult = selectedMarkets.find(
        (selected) =>
          resultMarkets.has(selected.market_type) &&
          selected.market_type !== market.market_type,
      )

      if (conflictingResult) {
        return 'No puedes combinar "Bilawal gana" con "Bilawal gana o empata".'
      }
    }

    /*
    * AMBOS MARCAN - PARTIDO COMPLETO
    */
    if (
      market.market_type === 'BTTS_YES' &&
      selectedMarkets.some(
        (selected) => selected.market_type === 'BTTS_NO',
      )
    ) {
      return 'No puedes combinar "Ambos marcan - Sí" con "Ambos marcan - No".'
    }

    if (
      market.market_type === 'BTTS_NO' &&
      selectedMarkets.some(
        (selected) => selected.market_type === 'BTTS_YES',
      )
    ) {
      return 'No puedes combinar "Ambos marcan - Sí" con "Ambos marcan - No".'
    }

    /*
    * AMBOS MARCAN - RELACIÓN CON 1ª PARTE
    *
    * Partido Sí + 1ª parte Sí:
    * la segunda apuesta está implícitamente contenida en la primera.
    *
    * Partido No + 1ª parte Sí:
    * matemáticamente imposible.
    *
    * Partido No + 1ª parte No:
    * redundante.
    *
    * Partido Sí + 1ª parte No:
    * sí tiene sentido y se permite.
    */
    if (
      market.market_type === 'BTTS_FIRST_HALF_YES' &&
      selectedMarkets.some(
        (selected) =>
          selected.market_type === 'BTTS_YES' ||
          selected.market_type === 'BTTS_NO',
      )
    ) {
      return 'No puedes combinar "Ambos marcan 1ª parte - Sí" con el mercado de Ambos marcan del partido completo.'
    }

    if (
      market.market_type === 'BTTS_FIRST_HALF_NO' &&
      selectedMarkets.some(
        (selected) => selected.market_type === 'BTTS_NO',
      )
    ) {
      return 'No puedes combinar "Ambos marcan - No" con "Ambos marcan 1ª parte - No".'
    }

    /*
    * MISMO BLOQUEO EN EL SENTIDO INVERSO
    */
    if (
      market.market_type === 'BTTS_YES' &&
      selectedMarkets.some(
        (selected) =>
          selected.market_type === 'BTTS_FIRST_HALF_YES',
      )
    ) {
      return 'No puedes combinar "Ambos marcan - Sí" con "Ambos marcan 1ª parte - Sí".'
    }

    if (
      market.market_type === 'BTTS_NO' &&
      selectedMarkets.some(
        (selected) =>
          selected.market_type === 'BTTS_FIRST_HALF_YES' ||
          selected.market_type === 'BTTS_FIRST_HALF_NO',
      )
    ) {
      return 'No puedes combinar "Ambos marcan - No" con el mercado de Ambos marcan de la 1ª parte.'
    }

    if (
      market.market_type === 'BTTS_FIRST_HALF_YES' &&
      selectedMarkets.some(
        (selected) => selected.market_type === 'BTTS_NO',
      )
    ) {
      return 'No puedes combinar "Ambos marcan 1ª parte - Sí" con "Ambos marcan - No".'
    }

    if (
      market.market_type === 'BTTS_FIRST_HALF_NO' &&
      selectedMarkets.some(
        (selected) => selected.market_type === 'BTTS_NO',
      )
    ) {
      return 'No puedes combinar "Ambos marcan 1ª parte - No" con "Ambos marcan - No".'
    }

    /*
    * MERCADOS DE JUGADOR
    */
    if (
      market.market_type === 'PLAYER_GOAL_OR_ASSIST' &&
      market.player_id
    ) {
      const conflictingMarket = selectedMarkets.find(
        (selected) =>
          selected.player_id === market.player_id &&
          (selected.market_type === 'PLAYER_GOAL' ||
            selected.market_type === 'PLAYER_ASSIST'),
      )

      if (conflictingMarket) {
        return 'No puedes combinar "marca o asiste" con "marca" o "asiste" del mismo jugador.'
      }
    }

    if (
      (market.market_type === 'PLAYER_GOAL' ||
        market.market_type === 'PLAYER_ASSIST') &&
      market.player_id
    ) {
      const conflictingMarket = selectedMarkets.find(
        (selected) =>
          selected.player_id === market.player_id &&
          selected.market_type === 'PLAYER_GOAL_OR_ASSIST',
      )

      if (conflictingMarket) {
        return 'No puedes combinar "marca" o "asiste" con "marca o asiste" del mismo jugador.'
      }
    }

    return null
  }

  function addMarketToSlip(market: Market) {
    setBetSlip((current) => {
      if (Object.prototype.hasOwnProperty.call(current, market.id)) {
        return current
      }

      const conflict = getMarketConflict(market, current)

      if (conflict) {
        alert(conflict)
        return current
      }

      return {
        ...current,
        [market.id]: 1,
      }
    })
  }

  function removeMarketFromSlip(marketId: string) {
    setBetSlip((current) => {
      const copy = { ...current }
      delete copy[marketId]
      return copy
    })
  }

  function setSlipCredits(marketId: string, credits: number) {
    setBetSlip((current) => ({
      ...current,
      [marketId]: credits,
    }))
  }

  function updateMatchStat(playerId: string, field: keyof MatchStatInput, value: string) {
    setMatchStatInputs((current) => ({
      ...current,
      [playerId]: {
        ...(current[playerId] || emptyMatchStatInput()),
        [field]: value,
      },
    }))
  }

  function getMatchStatValue(playerId: string, field: keyof MatchStatInput) {
    return matchStatInputs[playerId]?.[field] || ''
  }

  async function submitBets() {
    if (!currentRound || !profile) return

    if (!canSubmitBets) {
      alert('Debes hacer mínimo 2 apuestas y gastar todos tus créditos.')
      return
    }

    const exactA = exactBilawal.trim()
    const exactB = exactRival.trim()

    if ((exactA && !exactB) || (!exactA && exactB)) {
      alert('Rellena ambos goles del resultado exacto o deja ambos vacíos.')
      return
    }

    const payload = Object.entries(betSlip).map(([market_id, credits]) => ({
      market_id,
      credits,
    }))

    const { error } = await supabase.rpc('submit_user_bets', {
      p_round_id: currentRound.id,
      p_bets: payload,
      p_exact_bilawal: exactA ? Number(exactA) : null,
      p_exact_rival: exactB ? Number(exactB) : null,
    })

    if (error) {
      alert(error.message)
      return
    }

    setBetSlip({})
    setExactBilawal('')
    setExactRival('')
    await loadData()
  }

  async function validateRound() {
    if (!currentRound) return

    const bilawalGoals = Number(validateBilawal)
    const rivalGoals = Number(validateRival)
    const halftimeBilawalGoals = Number(validateHalftimeBilawal)
    const halftimeRivalGoals = Number(validateHalftimeRival)
    const matchTotalCards = Number(validateMatchTotalCards)

    if (
      !Number.isInteger(bilawalGoals) ||
      !Number.isInteger(rivalGoals) ||
      !Number.isInteger(halftimeBilawalGoals) ||
      !Number.isInteger(halftimeRivalGoals)
    ) {
      alert('Introduce el resultado final y el resultado de la primera parte.')
      return
    }

    if (
      validateMatchTotalCards.trim() === '' ||
      !Number.isInteger(matchTotalCards) ||
      matchTotalCards < 0
    ) {
      alert('Introduce el total de tarjetas del partido (0 o más).')
      return
    }

    if (
      bilawalGoals < 0 ||
      rivalGoals < 0 ||
      halftimeBilawalGoals < 0 ||
      halftimeRivalGoals < 0 ||
      halftimeBilawalGoals > bilawalGoals ||
      halftimeRivalGoals > rivalGoals
    ) {
      alert('El resultado de la primera parte no puede superar el resultado final ni tener goles negativos.')
      return
    }

    const playerStatsPayload = roundPlayersForCurrentRound.map((player) => ({
      player_id: player.id,
      played: finalPlayed[player.id] !== false,
      goals: parseNonNegativeInt(getMatchStatValue(player.id, 'goals')),
      assists: parseNonNegativeInt(getMatchStatValue(player.id, 'assists')),
      yellow_cards: parseNonNegativeInt(getMatchStatValue(player.id, 'yellow_cards')),
      red_cards: parseNonNegativeInt(getMatchStatValue(player.id, 'red_cards')),
    }))

    const { error } = await supabase.rpc('validate_round', {
      p_round_id: currentRound.id,
      p_bilawal_goals: bilawalGoals,
      p_rival_goals: rivalGoals,
      p_halftime_bilawal_goals: halftimeBilawalGoals,
      p_halftime_rival_goals: halftimeRivalGoals,
      p_match_total_cards: matchTotalCards,
      p_player_stats: playerStatsPayload,
    })

    if (error) {
      alert(error.message)
      return
    }

    setValidateBilawal('')
    setValidateRival('')
    setValidateHalftimeBilawal('')
    setValidateHalftimeRival('')
    setValidateMatchTotalCards('')
    setMatchStatInputs({})
    setFinalPlayed({})
    await loadData()
  }

  async function updateUserPoints(user: Profile) {
    const value = prompt(`Puntos de @${user.username}:`, String(user.points))

    if (!value) return

    const points = Number(value.replace(',', '.'))

    if (!Number.isFinite(points) || points < 0) {
      alert('Puntos inválidos.')
      return
    }

    const { error } = await supabase
      .from('profiles')
      .update({ points })
      .eq('id', user.id)

    if (error) alert(error.message)
    await loadData()
  }

  async function deleteUser(user: Profile) {
    if (!confirm(`¿Eliminar a @${user.username}?`)) return

    const { data, error } = await supabase.functions.invoke('delete-user', {
      body: { user_id: user.id },
    })

    if (error) {
      alert(`No se pudo eliminar a @${user.username}: ${error.message}`)
      return
    }

    if (!data?.success) {
      alert(`No se pudo eliminar a @${user.username}: ${data?.error || 'Error desconocido.'}`)
      return
    }

    await loadData()
  }

  function toggleId(list: string[], id: string) {
    return list.includes(id) ? list.filter((item) => item !== id) : [...list, id]
  }

  function renderStatusPill() {
    if (!currentRound) return <span className="status-pill">Sin ronda</span>

    if (currentRound.status === 'draft') {
      return <span className="status-pill status-closed">Ronda {currentRound.round_number} en borrador</span>
    }

    if (currentRound.status === 'validated') {
      return <span className="status-pill status-final">Ronda {currentRound.round_number} validada</span>
    }

    if (isRoundClosed(currentRound)) {
      return <span className="status-pill status-closed">Ronda {currentRound.round_number} cerrada</span>
    }

    return <span className="status-pill status-open">Ronda {currentRound.round_number} abierta</span>
  }

  if (loading) {
    return (
      <main className="page">
        <section className="card">
          <h2>BilaBet</h2>
          <p>Cargando...</p>
        </section>
      </main>
    )
  }

  if (!profile) {
    return (
      <main className="page">
        <section className="card auth-card">
          <img
            className="auth-logo"
            src={asset('bilalogo.jpeg')}
            alt="Bilawal FC"
          />

          <h1 className="app-title">BilaBet</h1>
          <h2>{authMode === 'login' ? 'Entrar' : 'Crear cuenta'}</h2>

          <input
            value={authUsername}
            onChange={(event) => setAuthUsername(event.target.value)}
            placeholder="@tu_instagram"
            autoCapitalize="none"
          />

          <input
            value={authPassword}
            onChange={(event) => setAuthPassword(event.target.value)}
            placeholder="Contraseña"
            type="password"
          />

          {authError && <div className="alert error">{authError}</div>}

          <button onClick={handleAuth}>
            {authMode === 'login' ? 'JUGAR' : 'CREAR CUENTA'}
          </button>

          <button
            className="secondary"
            onClick={() => {
              setAuthError('')
              setAuthMode(authMode === 'login' ? 'register' : 'login')
            }}
          >
            {authMode === 'login'
              ? 'No tengo cuenta'
              : 'Ya tengo cuenta'}
          </button>
        </section>
      </main>
    )
  }

  return (
    <main className="page">
      {isAdmin && showAdminPanel && (
        <section className="card admin-card">
          <img
            className="admin-logo"
            src={asset('bilalogo.jpeg')}
            alt="Bilawal FC"
          />

          <h2>🛠️ Panel admin</h2>

          <div className="admin-section">
            <h3>0. Ronda actual</h3>
            <div>{renderStatusPill()}</div>

            {currentRound && (
              <div className="round-summary">
                <b>Bilawal FC vs {currentRound.rival}</b>
                <span>Cierre: {formatDate(currentRound.closes_at)}</span>
              </div>
            )}
          </div>

          <div className="admin-section">
            <h3>1. Jugadores</h3>

            <input
              value={playerName}
              onChange={(event) => setPlayerName(event.target.value)}
              placeholder="Nombre jugador"
            />

            <div className="position-picker">
              {(['portero', 'defensa', 'medio', 'delantero'] as PlayerPosition[]).map((position) => (
                <label
                  key={position}
                  className={`position-chip ${playerPositions.includes(position) ? 'selected' : ''}`}
                >
                  <input
                    type="checkbox"
                    checked={playerPositions.includes(position)}
                    onChange={() => {
                      setPlayerPositions((current) => {
                        if (current.includes(position)) {
                          const next = current.filter((item) => item !== position)
                          return next.length ? next : current
                        }

                        return [...current, position]
                      })
                    }}
                  />
                  {positionLabels[position]}
                </label>
              ))}
            </div>

            <button onClick={savePlayer}>AÑADIR / ACTUALIZAR JUGADOR</button>

            <div className="mini-list">
              {players.map((player) => (
                <div className="mini-row" key={player.id}>
                  <span>
                    <b>{player.name}</b> · {getPlayerPositionsLabel(player)}
                  </span>

                  <div className="mini-actions">
                    <button className="small-btn" onClick={() => togglePlayerActive(player)}>
                      {player.active ? 'Activo' : 'Inactivo'}
                    </button>

                    <button className="small-btn danger" onClick={() => deletePlayer(player)}>
                      Eliminar
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="admin-section">
            <h3>2. Clasificación liga</h3>

            <div className="form-field">
              <label>Seleccionar equipo</label>
              <select
                value={selectedTeamId}
                onChange={(event) => selectLeagueTeam(event.target.value)}
              >
                <option value="">(Nuevo equipo)</option>
                {[...leagueTeams]
                  .sort((a, b) => a.name.localeCompare(b.name, 'es', { sensitivity: 'base' }))
                  .map((team) => (
                    <option key={team.id} value={team.id}>
                      {team.name}
                    </option>
                  ))}
              </select>
            </div>

            <div className="form-field">
              <label>Equipo</label>
              <input
                value={teamForm.name}
                onChange={(event) => setTeamForm({ ...teamForm, name: event.target.value })}
                placeholder="Nombre equipo"
              />
            </div>

            <div className="grid-3">
              <div className="form-field">
                <label>J</label>
                <input
                  type="number"
                  value={teamForm.played}
                  onChange={(e) => setTeamForm({ ...teamForm, played: Number(e.target.value) })}
                  placeholder="Partidos jugados"
                />
              </div>

              <div className="form-field">
                <label>G</label>
                <input
                  type="number"
                  value={teamForm.won}
                  onChange={(e) => setTeamForm({ ...teamForm, won: Number(e.target.value) })}
                  placeholder="Ganados"
                />
              </div>

              <div className="form-field">
                <label>E</label>
                <input
                  type="number"
                  value={teamForm.drawn}
                  onChange={(e) => setTeamForm({ ...teamForm, drawn: Number(e.target.value) })}
                  placeholder="Empatados"
                />
              </div>

              <div className="form-field">
                <label>P</label>
                <input
                  type="number"
                  value={teamForm.lost}
                  onChange={(e) => setTeamForm({ ...teamForm, lost: Number(e.target.value) })}
                  placeholder="Perdidos"
                />
              </div>

              <div className="form-field">
                <label>GF</label>
                <input
                  type="number"
                  value={teamForm.goals_for}
                  onChange={(e) => setTeamForm({ ...teamForm, goals_for: Number(e.target.value) })}
                  placeholder="Goles a favor"
                />
              </div>

              <div className="form-field">
                <label>GC</label>
                <input
                  type="number"
                  value={teamForm.goals_against}
                  onChange={(e) => setTeamForm({ ...teamForm, goals_against: Number(e.target.value) })}
                  placeholder="Goles en contra"
                />
              </div>
            </div>

            <div className="form-field">
              <label>Pts</label>
              <input
                type="number"
                value={teamForm.points}
                onChange={(event) => setTeamForm({ ...teamForm, points: Number(event.target.value) })}
                placeholder="Puntos"
              />
            </div>

            <button onClick={saveLeagueTeam}>AÑADIR / ACTUALIZAR EQUIPO</button>
          </div>

          <div className="admin-section">
            <h3>3. Usuarios</h3>

            <div className="mini-list">
              {sortedRanking.map((user) => (
                <div className="mini-row" key={user.id}>
                  <span>
                    <b>@{user.username}</b> · {formatPoints(user.points)} pts · 🔥 {user.current_streak}
                  </span>

                  <div className="mini-actions">
                    <button className="small-btn" onClick={() => updateUserPoints(user)}>
                      Pts
                    </button>

                    {user.role !== 'admin' && (
                      <button className="small-btn danger" onClick={() => deleteUser(user)}>
                        Eliminar
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="admin-section">
            <h3>4. Crear ronda</h3>

            <input
              value={roundRival}
              onChange={(event) => setRoundRival(event.target.value)}
              placeholder="Rival"
            />

            <input
              type="datetime-local"
              value={roundClose}
              onChange={(event) => setRoundClose(event.target.value)}
            />

            <div className="small-help">Marca aquí quién estará disponible para apostar. Esta selección queda fijada al crear la ronda: si un jugador no está marcado, sus mercados no se generan.</div>

            <div className="checklist">
              {activePlayers.map((player) => (
                <label className="check-item" key={player.id}>
                  <input
                    type="checkbox"
                    checked={availablePlayerIds.includes(player.id)}
                    onChange={() => setAvailablePlayerIds(toggleId(availablePlayerIds, player.id))}
                  />
                  <span>{player.name} · {getPlayerPositionsLabel(player)}</span>
                </label>
              ))}
            </div>

            <button onClick={createRound}>GENERAR RONDA Y CUOTAS</button>
          </div>

          {currentRound && (
            <div className="admin-section">
              <h3>5. Mercados y cuotas</h3>

              {currentRound.status === 'draft' && (
                <button onClick={activateCurrentRound} className="success">
                  ACTIVAR RONDA + CRÉDITOS
                </button>
              )}

              <div className="market-admin-list">
                {markets.map((market) => (
                  <div className={`market-admin-row ${!market.is_active ? 'disabled-row' : ''}`} key={market.id}>
                    <span>
                      <b>{market.label}</b>
                      <small>{market.market_type}</small>
                    </span>

                    <div className="mini-actions">
                      <button className="small-btn" onClick={() => updateMarketOdds(market)}>
                        {Number(market.odds).toFixed(1)}
                      </button>

                      <button className="small-btn" onClick={() => toggleMarket(market)}>
                        {market.is_active ? 'ON' : 'OFF'}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {currentRound && currentRound.status !== 'validated' && (
            <div className="admin-section">
              <h3>6. Validar partido</h3>

              <div className="grid-2">
                <div className="form-field">
                  <label>Bilawal · resultado final</label>
                  <input
                    type="number"
                    min={0}
                    value={validateBilawal}
                    onChange={(event) => setValidateBilawal(event.target.value)}
                    placeholder="0"
                  />
                </div>

                <div className="form-field">
                  <label>{currentRound.rival} · resultado final</label>
                  <input
                    type="number"
                    min={0}
                    value={validateRival}
                    onChange={(event) => setValidateRival(event.target.value)}
                    placeholder="0"
                  />
                </div>

                <div className="form-field">
                  <label>Bilawal · 1ª parte</label>
                  <input
                    type="number"
                    min={0}
                    value={validateHalftimeBilawal}
                    onChange={(event) => setValidateHalftimeBilawal(event.target.value)}
                    placeholder="0"
                  />
                </div>

                <div className="form-field">
                  <label>{currentRound.rival} · 1ª parte</label>
                  <input
                    type="number"
                    min={0}
                    value={validateHalftimeRival}
                    onChange={(event) => setValidateHalftimeRival(event.target.value)}
                    placeholder="0"
                  />
                </div>
              </div>

              <div className="form-field match-total-cards-field">
                <label>Total tarjetas del partido (Bilawal + {currentRound.rival})</label>
                <input
                  type="number"
                  min={0}
                  step={1}
                  value={validateMatchTotalCards}
                  onChange={(event) => setValidateMatchTotalCards(event.target.value)}
                  placeholder="Introduce el total, o 0 si no hubo tarjetas"
                />
                <div className="small-help">Cuenta las tarjetas de ambos equipos. Este total se usa para resolver los mercados de tarjetas; las tarjetas individuales de Bilawal siguen registrándose en las estadísticas de cada jugador.</div>
              </div>

              <h4>Jugadores que finalmente jugaron</h4>
              <div className="small-help">
                Aquí puedes corregir quién jugó realmente. Un jugador que no estaba disponible para apostar puede marcarse como que finalmente jugó para que cuente en sus estadísticas, pero sus mercados no se generan retroactivamente. Si un jugador sí estaba disponible para apostar y finalmente no jugó, sus mercados quedarán anulados y recibirán tantos puntos como créditos apostaron (cuota @1,00).
              </div>
              <div className="checklist">
                {roundPlayersForCurrentRound.map((player) => (
                  <label className="check-item" key={`played-${player.id}`}>
                    <input
                      type="checkbox"
                      checked={finalPlayed[player.id] !== false}
                      onChange={() => setFinalPlayed((current) => ({
                        ...current,
                        [player.id]: !(current[player.id] !== false),
                      }))}
                    />
                    <span>{player.name} · {getPlayerPositionsLabel(player)}</span>
                  </label>
                ))}
              </div>

              <h4>Estadísticas del partido</h4>
              <div className="match-stats-list">
                {roundPlayersForCurrentRound.filter((player) => finalPlayed[player.id] !== false).map((player) => (
                  <div className="match-stat-row" key={`stat-${player.id}`}>
                    <div className="match-stat-name">
                      <b>{player.name}</b>
                      <small>{getPlayerPositionsLabel(player)}</small>
                    </div>

                    <div className="match-stat-inputs">
                      <div>
                        <label>Gol</label>
                        <input
                          type="number"
                          min={0}
                          value={getMatchStatValue(player.id, 'goals')}
                          onChange={(event) => updateMatchStat(player.id, 'goals', event.target.value)}
                          placeholder="0"
                        />
                      </div>

                      <div>
                        <label>Asis</label>
                        <input
                          type="number"
                          min={0}
                          value={getMatchStatValue(player.id, 'assists')}
                          onChange={(event) => updateMatchStat(player.id, 'assists', event.target.value)}
                          placeholder="0"
                        />
                      </div>

                      <div>
                        <label>AM</label>
                        <input
                          type="number"
                          min={0}
                          value={getMatchStatValue(player.id, 'yellow_cards')}
                          onChange={(event) => updateMatchStat(player.id, 'yellow_cards', event.target.value)}
                          placeholder="0"
                        />
                      </div>

                      <div>
                        <label>RO</label>
                        <input
                          type="number"
                          min={0}
                          value={getMatchStatValue(player.id, 'red_cards')}
                          onChange={(event) => updateMatchStat(player.id, 'red_cards', event.target.value)}
                          placeholder="0"
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              <button className="warning" onClick={validateRound}>
                VALIDAR RONDA
              </button>
            </div>
          )}
        </section>
      )}

      <section className="card game-card">
        <img
          className="team-photo"
          src={asset('bilawal-team.jpeg')}
          alt="Bilawal FC"
        />

        {isAdmin && (
          <button
            className="admin-toggle-btn"
            onClick={() => setShowAdminPanel((current) => !current)}
          >
            {showAdminPanel ? 'OCULTAR PANEL ADMIN' : 'MOSTRAR PANEL ADMIN'}
          </button>
        )}

        <div className="top-user">
          <div>
            <h2>@{profile.username}</h2>
          </div>

          <button className="small-btn secondary" onClick={logout}>
            Salir
          </button>
        </div>

        <div className="wallet">💼 {profile.credits} créditos</div>

        <div className="status-box">{renderStatusPill()}</div>

        {currentRound && (
          <div className="next-match-card">
            <div className="label">PRÓXIMO PARTIDO</div>
            <div className="rival">Bilawal FC vs {currentRound.rival}</div>
            <div className="small-help">Cierre: {formatDate(currentRound.closes_at)}</div>
          </div>
        )}

        {currentRound &&
          currentRound.status === 'open' &&
          currentRound.credit_collection_enabled &&
          profile.credits === 0 &&
          bets.length === 0 &&
          !isRoundClosed(currentRound) && (
            <div className="credits-box">
              💰 Créditos semanales disponibles
              <button onClick={collectCredits}>RECOGER CRÉDITOS</button>
            </div>
          )}

        <div className="inner-card">
          <h3>📋 Clasificación liga</h3>

          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Pos</th>
                  <th>Equipo</th>
                  <th>J</th>
                  <th>G</th>
                  <th>E</th>
                  <th>P</th>
                  <th>GF</th>
                  <th>GC</th>
                  <th>DG</th>
                  <th>Pts</th>
                </tr>
              </thead>

              <tbody>
                {sortedLeague.map((team, index) => (
                  <tr key={team.id}>
                    <td><b>{index + 1}</b></td>
                    <td className="team-cell">{team.name}</td>
                    <td>{team.played}</td>
                    <td>{team.won}</td>
                    <td>{team.drawn}</td>
                    <td>{team.lost}</td>
                    <td>{team.goals_for}</td>
                    <td>{team.goals_against}</td>
                    <td>{team.goals_for - team.goals_against}</td>
                    <td><b>{team.points}</b></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="inner-card stats-card">
          <h3>📊 Estadísticas</h3>

          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Jugador</th>
                  <th>Pos</th>
                  <th>PJ</th>
                  <th>Gol</th>
                  <th>Asis</th>
                  <th>AM</th>
                  <th>RO</th>
                </tr>
              </thead>

              <tbody>
                {players.map((player) => {
                  const rows = playerStats.filter((s) => s.player_id === player.id)
                  const goals = rows.reduce((acc, row) => acc + Number(row.goals || 0), 0)
                  const assists = rows.reduce((acc, row) => acc + Number(row.assists || 0), 0)
                  const yellowCards = rows.reduce((acc, row) => acc + Number(row.yellow_cards || 0), 0)
                  const redCards = rows.reduce((acc, row) => acc + Number(row.red_cards || 0), 0)

                  return (
                    <tr key={player.id}>
                      <td className="team-cell">{player.name}</td>
                      <td>{getPlayerPositionsLabel(player)}</td>
                      <td>{rows.length}</td>
                      <td>{goals}</td>
                      <td>{assists}</td>
                      <td><span className="yellow-card">{yellowCards}</span></td>
                      <td><span className="red-card">{redCards}</span></td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>

        {currentRound && bets.length > 0 && (
          <div className="inner-card">
            <h3>🎟️ Tus Apuestas</h3>

            {submittedBetMarkets.map(({ bet, market }) => (
              <div className="ticket-row" key={bet.id}>
                <div>
                  <b>{market?.label || 'Mercado'}</b>
                  <small>
                    {bet.credits} créditos · cuota {Number(bet.odds_at_bet).toFixed(1)}
                  </small>
                </div>

                <span className={`bet-status ${bet.status}`}>
                  {bet.status === 'pending'
                    ? `${formatPoints(bet.credits * bet.odds_at_bet)} pts posibles`
                    : bet.status === 'won'
                      ? `+${formatPoints(bet.points_won)}`
                      : String(bet.status) === 'void'
                        ? `Anulada · +${formatPoints(bet.points_won)} pts`
                        : 'Fallada'}
                </span>
              </div>
            ))}

            {exactBet && (
              <div className="ticket-row purple">
                <div>
                  <b>Resultado exacto</b>
                  <small>
                    Bilawal {exactBet.bilawal_goals} - {exactBet.rival_goals} {currentRound.rival}
                  </small>
                </div>

                <span className={`bet-status ${exactBet.status}`}>
                  {exactBet.status === 'pending'
                    ? '+5 pts posibles'
                    : exactBet.status === 'won'
                      ? '+5'
                      : 'Fallada'}
                </span>
              </div>
            )}
          </div>
        )}

        {currentRound &&
          bets.length === 0 &&
          currentRound.status === 'open' &&
          !isRoundClosed(currentRound) &&
          profile.credits > 0 && (
            <div className="inner-card">
              <h3>🎲 Apuestas</h3>

              <div className="alert">
                Debes hacer mínimo <b>2 apuestas</b>, máximo <b>3 créditos</b> por apuesta y gastar todos tus créditos.
              </div>

              {Object.entries(groupedMarkets).map(([groupName, groupMarkets]) => {
                const isOpen = openMarketGroups[groupName] ?? groupName === 'Resultado del partido'

                return (
                  <div className="market-accordion" key={groupName}>
                    <button
                      type="button"
                      className="market-accordion-header"
                      onClick={() => toggleMarketGroup(groupName)}
                    >
                      <div>
                        <b>{groupName}</b>
                        <span>{groupMarkets.length} mercados disponibles</span>
                      </div>

                      <span className="accordion-arrow">{isOpen ? '⌃' : '⌄'}</span>
                    </button>

                    {isOpen && (
                      <div className="market-accordion-body">
                        {groupMarkets.map((market) => {
                          const alreadyAdded = Object.prototype.hasOwnProperty.call(betSlip, market.id)
                          const marketConflict = getMarketConflict(market, betSlip)

                          return (
                            <div className="market-card" key={market.id}>
                              <div>
                                <b>{market.label}</b>
                                <span>Cuota {Number(market.odds).toFixed(1)}</span>
                              </div>

                              <button
                                className={`small-btn ${alreadyAdded ? 'added' : ''}`}
                                disabled={alreadyAdded || !!marketConflict}
                                onClick={() => addMarketToSlip(market)}
                              >
                                {alreadyAdded ? 'Añadido ✓' : marketConflict ? 'No disponible' : 'Añadir'}
                              </button>
                            </div>
                          )
                        })}
                      </div>
                    )}
                  </div>
                )
              })}

              <div className="bet-slip">
                <h3>🧾 Hoja de apuestas</h3>

                {Object.keys(betSlip).length === 0 && (
                  <p className="small-help">Añade mercados para crear tu hoja de apuestas.</p>
                )}

                {Object.entries(betSlip).map(([marketId, credits]) => {
                  const market = markets.find((m) => m.id === marketId)
                  if (!market) return null

                  return (
                    <div className="slip-row" key={marketId}>
                      <div>
                        <b>{market.label}</b>
                        <small>Cuota {Number(market.odds).toFixed(1)}</small>
                      </div>

                      <div className="credit-pills">
                        {[1, 2, 3].map((value) => (
                          <button
                            key={value}
                            className={credits === value ? 'selected' : ''}
                            onClick={() => setSlipCredits(marketId, value)}
                          >
                            {value}
                          </button>
                        ))}

                        <button className="danger" onClick={() => removeMarketFromSlip(marketId)}>
                          ✕
                        </button>
                      </div>
                    </div>
                  )
                })}

                <div className={`bet-total ${canSubmitBets ? 'ok' : ''}`}>
                  <b>{totalStaked} / {profile.credits} créditos</b>
                  <span>Ganancia potencial: {formatPoints(potentialPoints)} pts</span>
                </div>
              </div>

              <div className="porra-card">
                <h3>⚽ Resultado exacto</h3>
                <p>Acierto opcional = <b>+5 puntos</b>. No cuesta créditos.</p>

                <div className="score-grid">
                  <div>
                    <label>Bilawal</label>
                    <input
                      type="number"
                      min={0}
                      value={exactBilawal}
                      onChange={(event) => setExactBilawal(event.target.value)}
                      placeholder="0"
                    />
                  </div>

                  <div className="score-sep">-</div>

                  <div>
                    <label>{currentRound.rival}</label>
                    <input
                      type="number"
                      min={0}
                      value={exactRival}
                      onChange={(event) => setExactRival(event.target.value)}
                      placeholder="0"
                    />
                  </div>
                </div>
              </div>

              <button className="success" disabled={!canSubmitBets} onClick={submitBets}>
                ENVIAR APUESTA
              </button>
            </div>
          )}

        <div className="ranking-section">
          <h3>🏆 Ranking</h3>
          <p className="small-help">Con racha de 2+ rondas ganando puntos recibes 6 créditos.</p>

          {sortedRanking.map((user, index) => (
            <div className="ranking-row" key={user.id}>
              <div>
                <span className="medal">
                  {index === 0 ? '🥇' : index === 1 ? '🥈' : index === 2 ? '🥉' : `${index + 1}.`}
                </span>

                <b>@{user.username}</b>

                {user.current_streak >= 2 && (
                  <span className="streak">🔥 {user.current_streak}</span>
                )}
              </div>

              <b>{formatPoints(user.points)} pts</b>
            </div>
          ))}
        </div>
      </section>
    </main>
  )
}

export default App